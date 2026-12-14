// @vitest-environment jsdom
// Escape during a Point find stops the find; a keyboard box drawn for a waiting request is the box alone.
import { createRef } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const runPointObjectWorker = vi.fn();
const preparePointObjectWorker = vi.fn(() => true);
const warmPointObjectWorker = vi.fn(async () => undefined);
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({
  runPointObjectWorker, preparePointObjectWorker, warmPointObjectWorker,
}));
const selectAskObject = vi.fn();
const warmAskObjectSelector = vi.fn(async () => false);
const declineAskObjectSelector = vi.fn();
vi.mock('@/ui/canvas/segmentation-lazy/askObjectSelector', () => ({
  selectAskObject, warmAskObjectSelector, declineAskObjectSelector, askObjectSelectorDeclined: () => false,
}));
const prepare = vi.fn(async () => ({ ok: false as boolean, reason: 'cpu-only' }));
vi.mock('@/ui/canvas/segmentation-lazy/promptSegmentationClient', () => ({ promptSegmentationClient: () => ({ prepare }) }));

const { AskAreaCanvasOverlay } = await import('./AskAreaCanvasOverlay');
const { resetAskAreaSelectorPrefetchForTests } = await import('./askAreaSegmentation');
const {
  beginAskAreaPendingRequest, getAskAreaRawState, resetAskAreaState, resetMarkedAskAreaMemory,
  setAskAreaToolMode, setAskMarkedArea, subscribeAskAreaPendingRequestComplete,
} = await import('./askAreaState');

const W = 100, H = 50;
const sample = () => ({ width: W, height: H, data: new Uint8Array(W * H * 4) });
let workspace: HTMLElement;

beforeEach(() => {
  resetAskAreaState();
  resetMarkedAskAreaMemory();
  resetAskAreaSelectorPrefetchForTests();
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  workspace.tabIndex = -1;
  document.body.append(workspace);
  act(() => useEditorStore.setState({ viewport: { ...useEditorStore.getState().viewport, zoom: 1, panX: 0, panY: 0 } }));
  vi.stubGlobal('Worker', class {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { gpu: {} }));
});

afterEach(() => {
  cleanup();
  workspace.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  runPointObjectWorker.mockReset();
  selectAskObject.mockReset();
  resetAskAreaSelectorPrefetchForTests();
  resetAskAreaState();
  act(() => useEditorStore.getState().setDocument(null));
});

describe('AskAreaCanvasOverlay: Escape and the keyboard box', () => {
  it('Escape during a Point find stops it: the late answer marks nothing and does not take focus', async () => {
    const doc = createBlankDocument(W, H, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    let resolveSelect = (_value: unknown) => undefined as void;
    selectAskObject.mockImplementation(() => new Promise(resolve => { resolveSelect = resolve; }));
    // The whole frame: the finder's answer is marked without a photo check (a background pick, said before Send).
    const object = new Float32Array(W * H).fill(1);
    runPointObjectWorker.mockResolvedValue({ mask: object, fellBack: false });
    const composerRef = createRef<HTMLTextAreaElement>();
    render(<>
      <textarea ref={composerRef} aria-label="Ask composer" />
      <AskAreaCanvasOverlay active returnManualMarkingFocusToCanvas composerRef={composerRef} sampleMergedPixels={sample} />
    </>);
    act(() => setAskAreaToolMode('point'));
    await vi.waitFor(() => expect(prepare).toHaveBeenCalled());
    const surface = document.querySelector('[data-ask-area-surface]')!;
    fireEvent(surface, new MouseEvent('pointerdown', { button: 0, clientX: 20, clientY: 15, bubbles: true }));
    await vi.waitFor(() => expect(selectAskObject).toHaveBeenCalledOnce());
    expect(getAskAreaRawState().finding).toBe(true);

    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(getAskAreaRawState().toolMode).toBe('idle');
    expect(document.activeElement).toBe(workspace);

    await act(async () => {
      resolveSelect({ ok: true, mask: object });
      await import('@/lib/segmentation/sam2MaskSelection');
      for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 10));
    });
    expect(getAskAreaRawState().entry).toBeNull();
    expect(getAskAreaRawState().finding).toBe(false);
    expect(document.activeElement).toBe(workspace);
    expect(document.querySelector('[data-ask-area-finding]')).toBeNull();
  });

  it('a keyboard box for a waiting request is the box alone, not merged with the old mark', () => {
    const doc = createBlankDocument(W, H, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    // Mark A: the top-left corner, outside the keyboard start box (33,16 34x17).
    const markA = new Float32Array(W * H);
    for (let y = 0; y < 10; y++) markA.fill(1, y * W, y * W + 10);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: W, height: H }, markA));
    const completed = vi.fn();
    const unsubscribe = subscribeAskAreaPendingRequestComplete(completed);
    render(<AskAreaCanvasOverlay active />);
    act(() => beginAskAreaPendingRequest({ key: 'k', text: 'darker here', prompt: 'Drag', mode: 'brush' }));
    const surface = document.querySelector<HTMLElement>('[data-ask-area-surface="brush"]')!;
    surface.focus();
    fireEvent.keyDown(surface, { key: 'ArrowDown' });
    fireEvent.keyDown(surface, { key: 'Enter' });
    expect(completed).toHaveBeenCalledOnce();
    const mask = getAskAreaRawState().entry!.featheredMask;
    expect(mask[5 * W + 5]).toBe(0);
    expect(mask[25 * W + 50]).toBe(1);
    unsubscribe();
  });
});
