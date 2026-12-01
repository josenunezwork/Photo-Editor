// @vitest-environment jsdom
/**
 * `bridge.captureHistogram` re-runs the layer's whole effect stack into an off-screen target and
 * then blocks on a synchronous `gl.readPixels` (Compositor.captureLayerHistogram). The Inspector
 * refreshes it from a document-revision effect, and a live preview stamps a fresh transient
 * (negative) revision on EVERY pointer tick of ANY effect slider — so without a guard the panel
 * pays that stall once per animation frame for the whole drag, on the same context the canvas
 * render loop is using, for a readout the commit refreshes anyway.
 *
 * These tests drive the real Radix slider, the real editor store and a real (stubbed) frame clock:
 * a drag must buy zero readbacks and the commit must buy exactly one. They also pin the two ways
 * a cheaper guard would be wrong — blanking the readout mid-drag, and suppressing the first read
 * for a layer that has none (a panel selected while some other surface is previewing).
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { HISTOGRAM_COPY } from '@/lib/shell/autoEnhanceCopy';
import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  persistInspectorDisclosurePrefs,
} from '@/lib/shell/panelDock';
import type { HistogramData } from '@/model/Histogram';
import type { Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { PanelDock } from '@/ui/layout/PanelDock';
import { TooltipProvider } from '@/ui/primitives';

import { ADJUSTMENT_DISCLOSURE_COPY } from './properties/AdjustmentDisclosure';
import { PropertiesPanel } from './PropertiesPanel';

const SLIDER_LABEL = 'Adjustment or filter opacity';

/** Distinguishable captures: the Nth readback is the only one that reads `N` samples. */
function histogramWithSampleCount(sampleCount: number): HistogramData {
  return {
    bins: 4,
    luminance: new Uint32Array([sampleCount, 0, 0, 0]),
    red: new Uint32Array([sampleCount, 0, 0, 0]),
    green: new Uint32Array([sampleCount, 0, 0, 0]),
    blue: new Uint32Array([sampleCount, 0, 0, 0]),
    max: sampleCount,
    sampleCount,
  };
}

function createResourceBridgeMock(overrides: Partial<LayerResourceBridge> = {}): LayerResourceBridge {
  return {
    applyCoverage: () => {},
    applyCoverageRegion: () => {},
    applyDisplacementWarp: () => {},
    applyImage: () => {},
    applyMask: () => {},
    captureCompositeSample: () => null,
    captureHistogram: () => null,
    clearLayer: () => {},
    copyLayer: () => {},
    copyMask: () => {},
    createLayer: () => {},
    createMask: () => {},
    deleteMask: () => {},
    disposeBackup: () => {},
    disposeLayer: () => {},
    duplicateLayer: () => {},
    flipLayer: () => {},
    getPerfStats: () => null,
    invalidateEffectCache: () => {},
    invalidateEffectCaches: () => {},
    replaceLayer: () => {},
    replaceMask: () => {},
    resampleDrawable: () => {},
    restoreLayer: () => {},
    restoreMask: () => {},
    rotateLayer: () => {},
    runBenchmark: () => null,
    uploadMask: () => {},
    ...overrides,
  };
}

/** A hand-driven frame clock: a real drag gets a frame between pointer moves. */
const frames: { id: number; callback: FrameRequestCallback }[] = [];
let nextFrameId = 1;

function flushFrames() {
  act(() => {
    for (const frame of frames.splice(0, frames.length)) {
      frame.callback(0);
    }
  });
}

let captureHistogram = vi.fn<(layer: Layer) => HistogramData | null>();

beforeEach(() => {
  frames.length = 0;
  nextFrameId = 1;
  vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = nextFrameId++;
    frames.push({ id, callback });
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    const index = frames.findIndex((frame) => frame.id === id);
    if (index >= 0) frames.splice(index, 1);
  });
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);

  let captures = 0;
  captureHistogram = vi.fn(() => histogramWithSampleCount(++captures));
  const draft = useEditorStore.getState().effectDraft;
  if (draft?.phase === 'active') useEditorStore.getState().cancelEffectParamChange(draft.token);
  else if (draft) useEditorStore.getState().keepEffectDraftCurrentState(draft.token);
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ captureHistogram }));
});

afterEach(() => {
  cleanup();
  const draft = useEditorStore.getState().effectDraft;
  if (draft?.phase === 'active') useEditorStore.getState().cancelEffectParamChange(draft.token);
  else if (draft) useEditorStore.getState().keepEffectDraftCurrentState(draft.token);
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The Nth readback's on-screen signature, e.g. `1 samples` for the mount capture. */
const samplesLabel = (capture: number) => capture.toLocaleString() + ' samples';

function seedEffectDocument() {
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  useEditorStore.getState().addEffectToActiveLayer('exposure');

  const document = useEditorStore.getState().document!;
  const layerId = document.activeLayerId!;
  const nodeId = document.layers.find((layer) => layer.id === layerId)!.effects[0]!.id;

  useEditorStore.getState().clearHistory();
  return { layerId, nodeId };
}

function renderPanel() {
  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
}

/** Give the Radix slider root a measurable track and working pointer capture under jsdom. */
function stubPointerTrack(root: HTMLElement) {
  vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({
    left: 0, top: 0, width: 100, height: 20, right: 100, bottom: 20, x: 0, y: 0, toJSON() {},
  });
  let captured = false;
  Object.defineProperties(root, {
    setPointerCapture: { configurable: true, value: () => { captured = true; } },
    hasPointerCapture: { configurable: true, value: () => captured },
    releasePointerCapture: { configurable: true, value: () => { captured = false; } },
  });
}

function opacitySliderRoot() {
  const disclosure = screen.getByRole('button', { name: ADJUSTMENT_DISCLOSURE_COPY.settings });
  if (disclosure.getAttribute('aria-expanded') !== 'true') fireEvent.click(disclosure);
  const root = screen.getByRole('slider', { name: SLIDER_LABEL }).closest('span.relative.flex');
  if (!(root instanceof HTMLElement)) throw new Error('Expected the Radix slider root');
  stubPointerTrack(root);
  return root;
}

describe('PropertiesPanel histogram readback', () => {
  it('opens and focuses the existing disclosure only for a request targeting the active layer', async () => {
    const { layerId } = seedEffectDocument();
    const previous = useEditorStore.getState();
    useEditorStore.setState({ experienceMode: 'essentials', activeEssentialPanel: 'properties', panelDockFocusRequest: null });
    const view = render(<CanvasActionsProvider><TooltipProvider><PanelDock /></TooltipProvider></CanvasActionsProvider>);

    try {
      flushFrames();
      const readout = screen.getByRole('button', { name: new RegExp('^' + HISTOGRAM_COPY.title) });
      expect(readout.getAttribute('aria-expanded')).toBe('false');

      const target = { kind: 'disclosure', id: 'histogram', documentId: previous.document!.id, layerId } as const;
      act(() => useEditorStore.getState().requestPanelDockFocus('properties', { ...target, documentId: 'previous-photo' }));
      expect(useEditorStore.getState().panelDockFocusRequest).toBeNull();
      expect(readout.getAttribute('aria-expanded')).toBe('false');

      act(() => useEditorStore.getState().requestPanelDockFocus('properties', target));
      await waitFor(() => expect(document.activeElement).toBe(readout));
      expect(readout.getAttribute('aria-expanded')).toBe('true');
      expect(readout.textContent).toContain(samplesLabel(1));
      expect(useEditorStore.getState().panelDockFocusRequest).toBeNull();
      expect(captureHistogram).toHaveBeenCalledTimes(1);
    } finally {
      view.unmount();
      useEditorStore.setState(previous);
    }
  });

  it('buys no GPU readback per preview tick and exactly one when the drag commits', () => {
    seedEffectDocument();
    renderPanel();
    flushFrames();
    expect(captureHistogram).toHaveBeenCalledTimes(1);

    const root = opacitySliderRoot();
    captureHistogram.mockClear();

    fireEvent.pointerDown(root, { pointerId: 1, clientX: 20, button: 0 });
    flushFrames();
    for (const clientX of [40, 60, 80]) {
      fireEvent.pointerMove(root, { pointerId: 1, clientX });
      flushFrames();
    }

    // Every tick above stamped a fresh transient revision and a fresh layer object.
    expect(isTransientRenderRevision(useEditorStore.getState().document!.revision)).toBe(true);
    expect(captureHistogram).not.toHaveBeenCalled();

    fireEvent.pointerUp(root, { pointerId: 1, clientX: 80 });
    fireEvent.lostPointerCapture(root, { pointerId: 1 });
    flushFrames();

    expect(isTransientRenderRevision(useEditorStore.getState().document!.revision)).toBe(false);
    expect(captureHistogram).toHaveBeenCalledTimes(1);
  });

  it('keeps the last committed readout on screen for the whole drag instead of blanking it', () => {
    seedEffectDocument();
    renderPanel();
    flushFrames();
    expect(screen.getAllByText(samplesLabel(1)).length).toBeGreaterThan(0);

    const root = opacitySliderRoot();
    fireEvent.pointerDown(root, { pointerId: 1, clientX: 20, button: 0 });
    flushFrames();
    fireEvent.pointerMove(root, { pointerId: 1, clientX: 70 });
    flushFrames();

    // Held, not cleared: suppressing the readback must not blank the tone readout.
    expect(screen.getAllByText(samplesLabel(1)).length).toBeGreaterThan(0);

    fireEvent.pointerUp(root, { pointerId: 1, clientX: 70 });
    fireEvent.lostPointerCapture(root, { pointerId: 1 });
    flushFrames();

    expect(screen.getAllByText(samplesLabel(2)).length).toBeGreaterThan(0);
    expect(screen.queryByText(samplesLabel(1))).toBeNull();
  });

  it('still takes the first readback for a layer selected while a preview is live', () => {
    const { layerId, nodeId } = seedEffectDocument();

    act(() => {
      const draft = useEditorStore.getState().beginEffectParamChange(layerId, nodeId, 'param');
      expect(draft.status).toBe('started');
      if (draft.status !== 'started') throw new Error('Expected a native effect draft');
      expect(useEditorStore.getState().previewEffectParam(draft.token, 'exposure', 0.5).status).toBe('previewed');
    });
    expect(isTransientRenderRevision(useEditorStore.getState().document!.revision)).toBe(true);

    renderPanel();
    flushFrames();

    // The transient guard holds a capture this layer already has; it must never
    // withhold the only one it could show.
    expect(captureHistogram).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText(samplesLabel(1)).length).toBeGreaterThan(0);
  });
});
