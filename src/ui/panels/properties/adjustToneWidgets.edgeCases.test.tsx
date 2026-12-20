// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { histogramFromPixels } from '@/engine/histogram';
import { defaultCurveMap, getOpDefinition, HUE_RANGE_LABELS } from '@/engine/ops/registry';
import { WHITE_BALANCE_PICK_COPY, sampleWhiteBalancePatch } from '@/lib/color/whiteBalancePick';
import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDock';
import type { CurveMap, LevelsMap } from '@/model/AdjustmentNode';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge, type ScopeSourceData } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { PropertiesPanel } from '@/ui/panels/PropertiesPanel';
import { TooltipProvider } from '@/ui/primitives';

import { curveSampleTone } from './CurvePhotoPicker';
import { ParamControlList } from './ParamControl';
import { RangeAdjustmentEditor, rangeAdjustmentLayout } from './RangeAdjustmentEditor';
import { CurvesWidget, HistogramStrip, LevelsWidget } from './ToneWidgets';
import { CURVE_EDIT_COPY } from './toneWidgetsCopy';
import { buildCurveInputSignature, useCurveInput } from './useCurveInput';
import { useEffectDraftGesture } from './useEffectDraftGesture';

class PointerEventPolyfill extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
  }
}

beforeEach(() => {
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('PointerEvent', PointerEventPolyfill);
  for (const proto of [HTMLElement.prototype, SVGElement.prototype]) {
    Object.defineProperties(proto, {
      scrollIntoView: { configurable: true, value: vi.fn() },
      setPointerCapture: { configurable: true, value: vi.fn() },
      hasPointerCapture: { configurable: true, value: vi.fn(() => false) },
      releasePointerCapture: { configurable: true, value: vi.fn() },
    });
  }
});

afterEach(() => {
  cleanup();
  const state = useEditorStore.getState();
  if (state.effectDraft) {
    if (state.effectDraft.phase === 'conflict') state.keepEffectDraftCurrentState(state.effectDraft.token);
    else state.cancelEffectParamChange(state.effectDraft.token);
  }
  state.setResourceBridge(null);
  state.setDocument(null);
  document.getElementById('canvas-workspace')?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function filledBuffer(width: number, height: number, r: number, g: number, b: number, a = 255): ScopeSourceData {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return { width, height, data };
}

describe('CurvePhotoPicker, useCurveInput, CurvesWidget, and PropertiesPanel real defects', () => {
  it.fails('Defect: curveSampleTone on the Alpha channel samples pixel alpha instead of RGB luminance', () => {
    // src/ui/panels/properties/CurvePhotoPicker.tsx:22-36 handles red/green/blue and falls through
    // to RGB luminance (mapped through curves.red/green/blue) for 'alpha'. A 50%-opacity white
    // pixel (255, 255, 255, 128) therefore returns 1.0 instead of 128/255, and a 78%-opacity
    // black pixel (0, 0, 0, 200) returns 0.0 instead of 200/255.
    const semiWhite: ScopeSourceData = { width: 1, height: 1, data: new Uint8Array([255, 255, 255, 128]) };
    const semiBlack: ScopeSourceData = { width: 1, height: 1, data: new Uint8Array([0, 0, 0, 200]) };

    expect(curveSampleTone(semiWhite, 0, 0, 'alpha', defaultCurveMap(), false)).toBeCloseTo(128 / 255, 5);
    expect(curveSampleTone(semiBlack, 0, 0, 'alpha', defaultCurveMap(), false)).toBeCloseTo(200 / 255, 5);
  });

  it.fails('Defect: buildCurveInputSignature and useCurveInput re-capture when an upstream effect opacity (Strength) changes', async () => {
    // src/ui/panels/properties/useCurveInput.ts:10-18 omits `opacity` in `serializeEnabledEffects`,
    // so fading an upstream Exposure/Brightness-Contrast effect from 100% down to 0% leaves
    // Levels/Curves histograms and photo-picker samples stale.
    const store = useEditorStore.getState();
    store.newDocument(100, 80, 'white');
    store.addEffectToActiveLayer('exposure');
    store.addEffectToActiveLayer('curves');
    const layer = activeLayerOf(useEditorStore.getState().document)!;
    const exposureId = layer.effects[0]!.id;
    const curvesId = layer.effects[1]!.id;
    store.setEffectParam(layer.id, exposureId, 'exposure', 1.5);

    const beforeSig = buildCurveInputSignature(useEditorStore.getState().document, layer.id, curvesId);
    const captureCurveInput = vi.fn(() => filledBuffer(2, 2, 180, 180, 180, 255));
    store.setResourceBridge({ captureCurveInput } as unknown as LayerResourceBridge);

    function Probe() {
      useCurveInput(curvesId);
      return null;
    }
    render(<Probe />);
    await waitFor(() => expect(captureCurveInput).toHaveBeenCalledTimes(1));

    act(() => {
      useEditorStore.getState().setEffectOpacity(layer.id, exposureId, 0);
    });

    const afterSig = buildCurveInputSignature(useEditorStore.getState().document, layer.id, curvesId);
    expect(afterSig).not.toBe(beforeSig);
    await waitFor(() => expect(captureCurveInput).toHaveBeenCalledTimes(2));
  });

  it.fails('Defect: nudging the Curves black endpoint right then back left should not spawn a phantom 3rd control point', () => {
    // src/ui/panels/properties/useCurvePointEditing.ts:163-168 allows moving an endpoint's X away
    // from 0/1, which causes normalizedPoints (src/engine/ops/curveMath.ts:216-222) to synthesize
    // a new point at x=0. Moving back left leaves 3 points stacked at x=0 instead of 2, and at
    // 64 points trying to move an endpoint fails with "At most 64 points.".
    const store = useEditorStore.getState();
    store.newDocument(60, 40, 'white');
    store.addEffectToActiveLayer('curves');
    const layerId = useEditorStore.getState().activeLayerId!;
    const nodeId = activeLayerOf(useEditorStore.getState().document)!.effects[0]!.id;
    const curves = () => activeLayerOf(useEditorStore.getState().document)!.effects[0]!.params.curves as CurveMap;

    function Control() {
      useEditorStore(state => state.document);
      const gestures = useEffectDraftGesture(layerId, nodeId);
      return <CurvesWidget createGesture={gestures.parameter('curves')} curves={curves()} histogram={null} />;
    }

    render(<TooltipProvider><Control /></TooltipProvider>);
    const lowPoint = screen.getByLabelText(/Curve point 1,/);
    lowPoint.focus();
    fireEvent.focus(lowPoint);

    fireEvent.keyDown(lowPoint, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyUp(lowPoint, { key: 'ArrowRight', shiftKey: true });
    expect(curves().value).toHaveLength(2);
  });

  it.fails('Defect: dragging a newly placed Curves point straight off the graph commits 0 History', () => {
    // src/ui/panels/properties/ToneWidgets.tsx:410-424 adds a point on pointerDown, removes it on
    // pointerUp when outside [-0.06, 1.06], and calls finishPointer(false) -> commitEffectParamChange.
    // Because commitEffectParamChange checks reference equality, discarding the brand-new point
    // pushes a spurious no-op "Curves" History step.
    const store = useEditorStore.getState();
    store.newDocument(60, 40, 'white');
    store.addEffectToActiveLayer('curves');
    const layerId = useEditorStore.getState().activeLayerId!;
    const nodeId = activeLayerOf(useEditorStore.getState().document)!.effects[0]!.id;
    store.clearHistory();
    const curves = () => activeLayerOf(useEditorStore.getState().document)!.effects[0]!.params.curves as CurveMap;

    function Control() {
      useEditorStore(state => state.document);
      const gestures = useEffectDraftGesture(layerId, nodeId);
      return <CurvesWidget createGesture={gestures.parameter('curves')} curves={curves()} histogram={null} />;
    }

    render(<TooltipProvider><Control /></TooltipProvider>);
    const graph = screen.getByRole('group', { name: CURVE_EDIT_COPY.editor });
    vi.spyOn(graph, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 256, height: 178, right: 256, bottom: 178, x: 0, y: 0, toJSON() {},
    });

    fireEvent.pointerDown(graph, { pointerId: 1, button: 0, clientX: 128, clientY: 89 });
    expect(curves().value).toHaveLength(3);
    fireEvent.pointerMove(graph, { pointerId: 1, clientX: 128, clientY: -40 });
    fireEvent.pointerUp(graph, { pointerId: 1, clientX: 128, clientY: -40 });

    expect(curves().value).toHaveLength(2);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.fails('Defect: Escape on an untouched freshly-added Levels adjustment layer cancels it cleanly without a spurious undo/redo round-trip', () => {
    // src/ui/panels/PropertiesPanel.tsx:1296-1305 calls `discardJustAddedEffect` on Escape for
    // Levels/Curves/Hue-Saturation. On an adjustment layer, `discardJustAddedEffect`
    // (src/state/editorStore.ts:6492-6502) runs `undo()` (removing the layer), sees `undoneLayer`
    // is missing, and runs `redo()` — leaving the untouched adjustment layer behind after firing
    // two extra document/history transitions.
    const store = useEditorStore.getState();
    store.newDocument(60, 40, 'white');
    store.clearHistory();

    const { container } = render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <PropertiesPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    act(() => useEditorStore.getState().addAdjustmentLayer('levels'));
    const adjLayer = activeLayerOf(useEditorStore.getState().document)!;
    const node = adjLayer.effects[0]!;
    expect(adjLayer.type).toBe('adjustment');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    const region = container.querySelector<HTMLElement>(`[data-effect-editor="${node.id}"]`)!;
    expect(region).toBeTruthy();
    region.focus();

    let documentTransitions = 0;
    const unsubscribe = useEditorStore.subscribe((next, prev) => {
      if (next.document !== prev.document) documentTransitions += 1;
    });
    try {
      fireEvent.keyDown(region, { key: 'Escape' });
    } finally {
      unsubscribe();
    }

    // Either Escape discards the fresh adjustment layer in 1 transition (0 layers added, 0 History),
    // or it ignores it with 0 transitions — never an undo()+redo() 2-transition bounce that leaves it behind.
    expect(useEditorStore.getState().document!.layers).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(documentTransitions).toBe(1);
  });
});

describe('White Balance eyedropper, Levels extremes, Hue/Saturation ranges, and HistogramStrip edge cases', () => {
  it('supports a second White Balance neutral pick after a first on an offset raster layer without compounding and undoes each pick', async () => {
    const store = useEditorStore.getState();
    store.newDocument(100, 100, 'transparent');
    const doc = useEditorStore.getState().document!;
    const layerId = doc.layers[0]!.id;
    // Offset raster layer by (20, 10) inside the 100x100 document.
    store.setDocument({
      ...doc,
      layers: doc.layers.map(layer => layer.id === layerId ? { ...layer, offset: { x: 20, y: 10 }, size: { w: 40, h: 40 } } : layer),
    });
    store.addEffectToActiveLayer('color-temperature');
    const nodeId = activeLayerOf(useEditorStore.getState().document)!.effects[0]!.id;
    store.clearHistory();

    // Left half of sample is warm-cast, right half is cool-cast.
    const width = 20;
    const height = 20;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        if (x < 10) {
          data[i] = 160; data[i + 1] = 140; data[i + 2] = 115; data[i + 3] = 255;
        } else {
          data[i] = 115; data[i + 1] = 140; data[i + 2] = 160; data[i + 3] = 255;
        }
      }
    }
    store.setResourceBridge({
      captureCurveInput: vi.fn(() => ({ width, height, data })),
    } as unknown as LayerResourceBridge);
    store.setViewport({ zoom: 1, panX: 0, panY: 0 });

    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    workspace.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
    document.body.append(workspace);

    function Harness() {
      const current = useEditorStore(state => state.document);
      const node = current!.layers.find(layer => layer.id === layerId)!.effects.find(effect => effect.id === nodeId)!;
      const gestures = useEffectDraftGesture(layerId, nodeId);
      return (
        <ParamControlList
          createGesture={gestures.parameter}
          createGroupGesture={gestures.group}
          histogram={null}
          node={node}
          setParam={(name, value) => useEditorStore.getState().setEffectParam(layerId, nodeId, name, value)}
          specs={getOpDefinition('color-temperature').params}
        />
      );
    }

    render(<TooltipProvider><Harness /></TooltipProvider>);
    const toggle = document.querySelector<HTMLButtonElement>('[data-white-balance-picker-toggle]')!;
    await waitFor(() => expect(toggle.getAttribute('aria-disabled')).toBe('false'));

    const params = () => activeLayerOf(useEditorStore.getState().document)!.effects[0]!.params;

    // First pick: click outside the offset layer (5, 5) -> refused as out-of-bounds, 0 History.
    fireEvent.click(toggle);
    const overlay1 = screen.getByRole('group', { name: WHITE_BALANCE_PICK_COPY.button });
    fireEvent.pointerDown(overlay1, { pointerId: 1, button: 0, clientX: 5, clientY: 5 });
    expect(screen.getByRole('status').textContent).toBe(WHITE_BALANCE_PICK_COPY.outOfBounds);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Click left half of offset layer: doc (30, 30) -> layer-local (10, 20) -> nx=0.25 (warm half).
    fireEvent.pointerDown(overlay1, { pointerId: 2, button: 0, clientX: 30, clientY: 30 });
    expect(Number(params().temperature)).toBeLessThan(-0.2);
    const afterFirst = { temperature: params().temperature, tint: params().tint };
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    // Second pick: open again and click right half: doc (50, 30) -> layer-local (30, 20) -> nx=0.75 (cool half).
    fireEvent.click(toggle);
    const overlay2 = screen.getByRole('group', { name: WHITE_BALANCE_PICK_COPY.button });
    fireEvent.pointerDown(overlay2, { pointerId: 3, button: 0, clientX: 50, clientY: 30 });
    expect(Number(params().temperature)).toBeGreaterThan(0.2);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(2);

    // Undo twice restores first pick then neutral (0, 0).
    act(() => useEditorStore.getState().undo());
    expect({ temperature: params().temperature, tint: params().tint }).toEqual(afterFirst);
    act(() => useEditorStore.getState().undo());
    expect({ temperature: params().temperature, tint: params().tint }).toEqual({ temperature: 0, tint: 0 });
  });

  it('rejects zero-size and truncated buffers safely in sampleWhiteBalancePatch', () => {
    expect(sampleWhiteBalancePatch({ width: 0, height: 10, data: new Uint8Array(0) }, 0.5, 0.5).ok).toBe(false);
    expect(sampleWhiteBalancePatch({ width: 10, height: 0, data: new Uint8Array(0) }, 0.5, 0.5).ok).toBe(false);
    expect(sampleWhiteBalancePatch({ width: 4, height: 4, data: new Uint8Array(0) }, 0.5, 0.5)).toMatchObject({
      ok: false,
      reason: 'transparent',
    });
  });

  it('handles Levels Reset Input/Output after extreme marker edits and Undo cleanly', () => {
    const store = useEditorStore.getState();
    store.newDocument(60, 40, 'white');
    store.addEffectToActiveLayer('levels');
    const layerId = useEditorStore.getState().activeLayerId!;
    const nodeId = activeLayerOf(useEditorStore.getState().document)!.effects[0]!.id;
    store.clearHistory();
    const levels = () => activeLayerOf(useEditorStore.getState().document)!.effects[0]!.params.levels as LevelsMap;

    function Control() {
      useEditorStore(state => state.document);
      const gestures = useEffectDraftGesture(layerId, nodeId);
      return (
        <LevelsWidget
          createGesture={gestures.parameter('levels')}
          histogram={null}
          levels={levels()}
          onSet={(next) => useEditorStore.getState().setEffectParam(layerId, nodeId, 'levels', next)}
        />
      );
    }

    render(<TooltipProvider><Control /></TooltipProvider>);
    const lowMarker = document.querySelector<HTMLButtonElement>('[data-levels-marker="lowInput"]')!;
    const track = document.querySelector<HTMLDivElement>('[data-levels-markers="true"]')!;
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 200, height: 16, right: 200, bottom: 16, x: 0, y: 0, toJSON() {},
    });

    // Drag Input black to 0.5, commit, then Reset Input and Undo.
    fireEvent.pointerDown(lowMarker, { button: 0, pointerId: 1, clientX: 0 });
    fireEvent.pointerMove(lowMarker, { pointerId: 1, clientX: 100 });
    fireEvent.pointerUp(lowMarker, { pointerId: 1, clientX: 100 });
    expect(levels().value.lowInput).toBeCloseTo(0.5, 5);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    const resetInput = document.querySelector<HTMLButtonElement>('[data-levels-reset="input"]')!;
    fireEvent.click(resetInput);
    expect(levels().value.lowInput).toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(2);

    act(() => useEditorStore.getState().undo());
    expect(levels().value.lowInput).toBeCloseTo(0.5, 5);
    act(() => useEditorStore.getState().undo());
    expect(levels().value.lowInput).toBe(0);
  });

  it('clamps extreme typed values in Hue/Saturation RangeAdjustmentEditor and tracks edited ranges across switches', async () => {
    const store = useEditorStore.getState();
    store.newDocument(60, 40, 'white');
    store.addEffectToActiveLayer('hue-saturation');
    const layerId = useEditorStore.getState().activeLayerId!;
    const nodeId = activeLayerOf(useEditorStore.getState().document)!.effects[0]!.id;
    store.clearHistory();

    function Control() {
      const current = useEditorStore(state => state.document);
      const node = current!.layers.find(layer => layer.id === layerId)!.effects.find(effect => effect.id === nodeId)!;
      const gestures = useEffectDraftGesture(layerId, nodeId);
      const layout = rangeAdjustmentLayout(node, getOpDefinition('hue-saturation'))!;
      return (
        <RangeAdjustmentEditor
          admit={() => true}
          createGesture={gestures.parameter}
          histogram={null}
          isComposing={() => false}
          layout={layout}
          node={node}
          setParam={(name, value) => useEditorStore.getState().setEffectParam(layerId, nodeId, name, value)}
        />
      );
    }

    render(<TooltipProvider><Control /></TooltipProvider>);
    const hueInput = screen.getByRole('spinbutton', { name: `Hue ranges ${HUE_RANGE_LABELS[0]} value` }) as HTMLInputElement;
    fireEvent.focus(hueInput);
    fireEvent.change(hueInput, { target: { value: '999' } });
    fireEvent.keyDown(hueInput, { key: 'Enter' });

    const hueParam = () => activeLayerOf(useEditorStore.getState().document)!.effects[0]!.params.hue as number[];
    expect(hueParam()[0]).toBe(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    // Switch to Reds and type -999 -> clamps to -1 (-180°).
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Color range' }));
    await user.click(screen.getByRole('option', { name: 'Reds' }));

    const redHueInput = screen.getByRole('spinbutton', { name: 'Hue ranges Reds value' }) as HTMLInputElement;
    fireEvent.focus(redHueInput);
    fireEvent.change(redHueInput, { target: { value: '-999' } });
    fireEvent.keyDown(redHueInput, { key: 'Enter' });

    expect(hueParam()[1]).toBe(-1);
    expect(hueParam()[0]).toBe(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(2);

    act(() => useEditorStore.getState().undo());
    expect(hueParam()[1]).toBe(0);
    expect(hueParam()[0]).toBe(1);
  });

  it('renders HistogramStrip cleanly for empty, transparent-only, and single-pixel histograms across linear and log scales', () => {
    const empty = histogramFromPixels(new Uint8Array(0), 256);
    expect(empty.sampleCount).toBe(0);
    expect(empty.max).toBe(0);

    const transparent = histogramFromPixels(new Uint8Array([255, 0, 0, 0, 0, 255, 0, 0]), 256);
    expect(transparent.sampleCount).toBe(0);

    const single = histogramFromPixels(new Uint8Array([64, 128, 192, 255]), 256);
    expect(single.sampleCount).toBe(1);
    expect(single.max).toBe(1);

    const { rerender, container } = render(
      <TooltipProvider>
        <HistogramStrip histogram={empty} />
      </TooltipProvider>,
    );
    expect(container.textContent).toContain('0 samples');

    rerender(
      <TooltipProvider>
        <HistogramStrip histogram={single} />
      </TooltipProvider>,
    );
    expect(container.textContent).toContain('1 samples');
    // Toggle Log scale and Red channel — no NaN path coordinates.
    fireEvent.click(screen.getByRole('radio', { name: 'Log' }));
    fireEvent.click(screen.getByRole('radio', { name: 'R' }));
    for (const path of container.querySelectorAll('path')) {
      expect(path.getAttribute('d')).not.toContain('NaN');
    }
  });
});
