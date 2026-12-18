// @vitest-environment jsdom
// The mounted overlay, not a test, gives Ask its right-click marker: a right-click on the photo marks, not the layer picker.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({
  runPointObjectWorker: vi.fn(), preparePointObjectWorker: vi.fn(() => true), warmPointObjectWorker: vi.fn(async () => undefined),
}));
vi.mock('@/ui/canvas/segmentation-lazy/askObjectSelector', () => ({
  selectAskObject: vi.fn(), warmAskObjectSelector: vi.fn(async () => false), declineAskObjectSelector: vi.fn(), askObjectSelectorDeclined: () => false,
}));
vi.mock('@/ui/canvas/segmentation-lazy/promptSegmentationClient', () => ({
  promptSegmentationClient: () => ({ prepare: vi.fn(async () => ({ ok: false, reason: 'cpu-only' })) }),
}));

const { AskAreaCanvasOverlay } = await import('./AskAreaCanvasOverlay');
const { AskAreaComposerBar, preloadAskMarkMenu } = await import('./AskAreaComposerBar');
const { ASK_AREA_CONTEXT_EVENT, resetAskAreaMenuForTests } = await import('./askAreaMenu');
const { getAskAreaRawState, resetAskAreaState, resetMarkedAskAreaMemory } = await import('./askAreaState');

let workspace: HTMLElement;
beforeAll(() => preloadAskMarkMenu());
beforeEach(() => {
  resetAskAreaState();
  resetMarkedAskAreaMemory();
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  act(() => useEditorStore.setState({ viewport: { ...useEditorStore.getState().viewport, zoom: 1, panX: 0, panY: 0 } }));
  vi.stubGlobal('Worker', class {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  workspace.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetAskAreaMenuForTests();
  resetAskAreaState();
  act(() => useEditorStore.getState().setDocument(null));
});

function rightClick(documentId: string): CustomEvent {
  const event = new CustomEvent(ASK_AREA_CONTEXT_EVENT, { cancelable: true, detail: { documentId, x: 20, y: 10, layerIds: ['a'], pickLayer: vi.fn() } });
  act(() => { window.dispatchEvent(event); });
  return event;
}

describe('AskAreaCanvasOverlay: right-click on the photo', () => {
  it('marks the object under the pointer once the overlay is mounted, with nothing provided by hand', async () => {
    const doc = createBlankDocument(40, 20, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    render(<TooltipProvider>
      <AskAreaCanvasOverlay active />
      <AskAreaComposerBar />
    </TooltipProvider>);
    await act(async () => { await Promise.resolve(); });
    const event = rightClick(doc.id);
    expect(event.defaultPrevented).toBe(true);
    // No pixels to sample: the overlay marks a disc round the click, so a mark now stands.
    expect(getAskAreaRawState().entry?.documentId).toBe(doc.id);
  });

  it('leaves the right-click to the layer picker while the overlay is not active', async () => {
    const doc = createBlankDocument(40, 20, 'Photo');
    act(() => useEditorStore.getState().setDocument(doc));
    render(<TooltipProvider>
      <AskAreaCanvasOverlay active={false} />
      <AskAreaComposerBar />
    </TooltipProvider>);
    await act(async () => { await Promise.resolve(); });
    expect(rightClick(doc.id).defaultPrevented).toBe(false);
  });
});
