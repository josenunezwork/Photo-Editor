// @vitest-environment jsdom
import { readFileSync } from 'node:fs';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { defaultCurveMap, defaultLevelsMap } from '@/engine/ops/registry';
import type { HistogramData } from '@/model/Histogram';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { CurvesWidget, HistogramStrip, LevelsWidget } from './ToneWidgets';
import { useEffectDraftGesture, type EffectGestureFactory } from './useEffectDraftGesture';
import { curvePointCount, LEVELS_INLINE_COPY, CURVE_EDIT_COPY, CURVE_PRESETS, HISTOGRAM_SOURCE_LABEL, HISTOGRAM_SOURCE_TOOLTIP, histogramLevelReadout } from './toneWidgetsCopy';

beforeEach(() => {
  Object.defineProperties(HTMLElement.prototype, {
    scrollIntoView: { configurable: true, value: vi.fn() },
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: vi.fn(() => false) },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
});

afterEach(() => {
  cleanup();
  const draft = useEditorStore.getState().effectDraft;
  if (draft?.phase === 'active') useEditorStore.getState().cancelEffectParamChange(draft.token);
  else if (draft) useEditorStore.getState().keepEffectDraftCurrentState(draft.token);
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
});

const historySize = () => useEditorStore.getState().history.undoStack.length;

function levelsFixture() {
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  useEditorStore.getState().addEffectToActiveLayer('levels');
  const document = useEditorStore.getState().document!;
  const layerId = document.activeLayerId!;
  const nodeId = document.layers.find((layer) => layer.id === layerId)!.effects[0]!.id;
  useEditorStore.getState().clearHistory();
  const begin = vi.fn();
  const commit = vi.fn();
  const levels = () => useEditorStore.getState().document!.layers
    .find((layer) => layer.id === layerId)!.effects.find((effect) => effect.id === nodeId)!.params.levels as ReturnType<typeof defaultLevelsMap>;
  function Control() {
    const current = useEditorStore((state) => state.document);
    const gestures = useEffectDraftGesture(layerId, nodeId);
    return <LevelsWidget
      createGesture={() => {
        begin();
        const handle = gestures.parameter('levels')();
        return handle ? { ...handle, commit: () => { commit(); return handle.commit(); } } : null;
      }}
      histogram={null}
      levels={current!.layers.find((layer) => layer.id === layerId)!.effects.find((effect) => effect.id === nodeId)!.params.levels as ReturnType<typeof defaultLevelsMap>}
      onSet={(next) => useEditorStore.getState().setEffectParam(layerId, nodeId, 'levels', next)}
    />;
  }
  render(<TooltipProvider><Control /></TooltipProvider>);
  const slider = (name: string) => screen.getByRole('slider', { name });
  return { begin, commit, layerId, levels, nodeId, slider };
}

describe('LevelsWidget effect draft gestures', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
    vi.stubGlobal('PointerEvent', class extends MouseEvent {
      readonly pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
    });
    useEditorStore.getState().setDocument(null);
  });

  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it.each([
    ['Input black', 'lowInput'],
    ['Input white', 'highInput'],
    ['Output black', 'lowOutput'],
    ['Output white', 'highOutput'],
  ] as const)('records %s keyboard edits as one undoable command', async (name, field) => {
    const editor = levelsFixture();
    const slider = editor.slider(name);
    slider.focus();
    await userEvent.setup().keyboard(field.startsWith('high') ? '{ArrowLeft}' : '{ArrowRight}');

    expect(historySize()).toBe(1);
    expect(editor.begin).toHaveBeenCalledOnce();
    expect(editor.commit).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().effectDraft).toBeNull();
    const changed = editor.levels().value[field];
    act(() => { useEditorStore.getState().undo(); });
    expect(editor.levels().value[field]).toBe(field.startsWith('high') ? 1 : 0);
    act(() => { useEditorStore.getState().redo(); });
    expect(editor.levels().value[field]).toBe(changed);
  });

  it('keeps a constrained endpoint no-op from opening or clearing a foreign draft', () => {
    const editor = levelsFixture();
    act(() => { useEditorStore.getState().addEffectToActiveLayer('exposure'); });
    const foreignNode = useEditorStore.getState().document!.layers.find(layer => layer.id === editor.layerId)!.effects[1]!;
    useEditorStore.getState().clearHistory();
    const started = useEditorStore.getState().beginEffectParamChange(editor.layerId, foreignNode.id);
    expect(started.status).toBe('started');
    const foreignDraft = useEditorStore.getState().effectDraft;

    const slider = editor.slider('Input black');
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    fireEvent.keyUp(slider, { key: 'ArrowLeft' });

    expect(editor.begin).not.toHaveBeenCalled();
    expect(editor.commit).not.toHaveBeenCalled();
    expect(historySize()).toBe(0);
    expect(useEditorStore.getState().effectDraft).toBe(foreignDraft);
    expect(useEditorStore.getState().effectDraft).toMatchObject({ phase: 'active', layerId: editor.layerId, nodeId: foreignNode.id });
  });

  it('settles a Levels pointer cancel once and ignores the late release', () => {
    const editor = levelsFixture();
    const root = editor.slider('Input black').closest('span.relative.flex') as HTMLElement;
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 20, right: 100, bottom: 20, x: 0, y: 0, toJSON() {} });
    let captured = false;
    Object.defineProperties(root, {
      setPointerCapture: { configurable: true, value: () => { captured = true; } },
      hasPointerCapture: { configurable: true, value: () => captured },
      releasePointerCapture: { configurable: true, value: () => { captured = false; } },
    });

    fireEvent.pointerDown(root, { pointerId: 1, clientX: 50, button: 0 });
    fireEvent.pointerCancel(root, { pointerId: 1 });
    fireEvent.pointerUp(root, { pointerId: 1 });
    fireEvent.lostPointerCapture(root, { pointerId: 1 });

    expect(historySize()).toBe(1);
    expect(editor.commit).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().effectDraft).toBeNull();
  });

  it('settles an active Gamma slider before its direct numeric command', () => {
    const editor = levelsFixture();
    const gamma = editor.slider('Gamma');
    gamma.focus();
    fireEvent.keyDown(gamma, { key: 'ArrowRight' });
    const input = screen.getByRole('spinbutton', { name: 'Gamma value' });
    input.focus();
    fireEvent.change(input, { target: { value: '2' } });
    // The numeric field submits its discrete command on blur.
    fireEvent.blur(input);

    expect(historySize()).toBe(2);
    expect(useEditorStore.getState().effectDraft).toBeNull();
    act(() => { useEditorStore.getState().undo(); });
    expect(editor.levels().value.gamma).toBeCloseTo(1.01, 5);
    act(() => { useEditorStore.getState().undo(); });
    expect(editor.levels().value.gamma).toBe(1);
  });
});

describe('HistogramStrip theme-aware channel marks', () => {
  it('draws every RGB overlay with an opaque semantic stroke', () => {
    const histogram: HistogramData = {
      bins: 3,
      luminance: new Uint32Array([1, 2, 3]),
      red: new Uint32Array([3, 1, 2]),
      green: new Uint32Array([2, 3, 1]),
      blue: new Uint32Array([1, 3, 2]),
      max: 3,
      sampleCount: 6,
    };
    const { container } = render(
      <TooltipProvider>
        <HistogramStrip histogram={histogram} />
      </TooltipProvider>,
    );

    const paths = [...container.querySelectorAll('path')];
    const fillIndices: number[] = [];
    const strokeIndices: number[] = [];
    for (const color of ['red', 'green', 'blue']) {
      const fillIndex = paths.findIndex((path) => path.getAttribute('fill')?.includes(`var(--graph-${color})`));
      const strokeIndex = paths.findIndex((path) => (
        path.getAttribute('stroke') === `var(--graph-${color})`
        && path.getAttribute('stroke-width') === '1'
      ));
      expect(fillIndex).toBeGreaterThanOrEqual(0);
      expect(strokeIndex).toBeGreaterThanOrEqual(0);
      expect(paths[strokeIndex]?.getAttribute('fill')).toBe('none');
      fillIndices.push(fillIndex);
      strokeIndices.push(strokeIndex);
    }
    expect(Math.max(...fillIndices)).toBeLessThan(Math.min(...strokeIndices));
  });
});

describe('HistogramStrip names its source', () => {
  const histogram: HistogramData = {
    bins: 3,
    luminance: new Uint32Array([1, 2, 3]),
    red: new Uint32Array([3, 1, 2]),
    green: new Uint32Array([2, 3, 1]),
    blue: new Uint32Array([1, 3, 2]),
    max: 3,
    sampleCount: 6,
  };

  // Radix measures the open tooltip's arrow with `useSize`, which reads ResizeObserver on mount.
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  function renderStrip(data: HistogramData | null = histogram) {
    return render(<TooltipProvider><HistogramStrip histogram={data} /></TooltipProvider>);
  }

  it('states what was measured instead of repeating the disclosure title', () => {
    renderStrip();

    // The strip sat one line under a disclosure already titled “Histogram” and said the word again,
    // so nothing on screen distinguished a layer measurement from a picture measurement — and the
    // four Auto corrections act on this same layer histogram.
    expect(screen.getByText(HISTOGRAM_SOURCE_LABEL)).not.toBeNull();
    expect(screen.queryByText('Histogram')).toBeNull();
  });

  it('reads the tone under the pointer and its share of the layer, and clears when the pointer leaves', () => {
    const luminance = new Uint32Array(256);
    luminance[128] = 25;
    luminance[0] = 75;
    const { container } = renderStrip({ bins: 256, luminance, red: luminance, green: luminance, blue: luminance, max: 75, sampleCount: 100 });
    const graph = container.querySelector('svg')!.parentElement!;
    vi.spyOn(graph, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 0, 256, 56));
    fireEvent(graph, new MouseEvent('pointermove', { bubbles: true, clientX: 138 }));
    expect(screen.getByText('Level 128 · 25.0%')).not.toBeNull();
    fireEvent.pointerLeave(graph);
    expect(screen.queryByText(/^Level/)).toBeNull();
    expect(histogramLevelReadout(3, 1, 100_000)).toBe('Level 3 · <0.1%');
  });

  it('reaches the full sentence from the keyboard, with no pointer route required', async () => {
    renderStrip();
    const source = screen.getByText(HISTOGRAM_SOURCE_LABEL);

    source.focus();
    // A span is not focusable by default; without the tab stop the tooltip would be pointer-only.
    expect(document.activeElement).toBe(source);

    const described = await screen.findAllByText(HISTOGRAM_SOURCE_TOOLTIP);
    expect(described.length).toBeGreaterThan(0);
    expect(source.getAttribute('aria-describedby')).not.toBeNull();
  });

  it('does not repeat the sample count the Adjust header already shows', () => {
    const { unmount } = renderStrip();

    expect(screen.queryByText('6 samples')).toBeNull();
    unmount();
    renderStrip(null);
    expect(screen.queryByText('No sample')).toBeNull();
  });
});

function curveGesture(
  onPreview: (value: ReturnType<typeof defaultCurveMap>) => void = vi.fn(),
  onCancel: () => void = vi.fn(),
): EffectGestureFactory<ReturnType<typeof defaultCurveMap>> {
  return () => ({
    preview: value => { onPreview(value); return true; },
    commit: () => true,
    cancel: () => { onCancel(); return true; },
  });
}

describe('CurvesWidget point interaction', () => {
  it('creates and announces a selected control point from the keyboard', async () => {
    useEditorStore.getState().newDocument(40, 30, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('curves');
    const layerId = useEditorStore.getState().activeLayerId!;
    const nodeId = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
    const currentCurves = () => useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!
      .effects.find(node => node.id === nodeId)!.params.curves as ReturnType<typeof defaultCurveMap>;
    const original = currentCurves();
    useEditorStore.getState().clearHistory();
    function Control() {
      useEditorStore(state => state.document);
      const gestures = useEffectDraftGesture(layerId, nodeId);
      return <CurvesWidget createGesture={gestures.parameter('curves')} curves={currentCurves()} histogram={null} />;
    }
    render(<TooltipProvider><Control /></TooltipProvider>);
    const user = userEvent.setup();
    screen.getByRole('button', { name: 'Add point' }).focus();
    await user.keyboard('{Enter}');

    expect(currentCurves().value).toHaveLength(3);
    expect(currentCurves().value[1]).toMatchObject({ x: 0.5, y: 0.5 });
    expect(screen.getByText(curvePointCount(3)).getAttribute('role')).toBe('status');
    expect((screen.getByLabelText('Curve point input') as HTMLInputElement).value).toBe('127.5');
    expect(historySize()).toBe(1);
    expect(useEditorStore.getState().effectDraft).toBeNull();
    const added = currentCurves();
    act(() => useEditorStore.getState().undo());
    expect(currentCurves()).toEqual(original);
    act(() => useEditorStore.getState().redo());
    expect(currentCurves()).toEqual(added);
  });

  it('scrubs a selected curve coordinate through one native transaction', () => {
    vi.stubGlobal('PointerEvent', class extends MouseEvent {
      readonly pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
    });
    const curves = defaultCurveMap();
    curves.value = [{ id: 'low', x: 0, y: 0 }, { id: 'mid', x: 0.5, y: 0.5 }, { id: 'high', x: 1, y: 1 }];
    const preview = vi.fn((_value: unknown) => true);
    const commit = vi.fn(() => true);
    render(<TooltipProvider><CurvesWidget createGesture={() => ({ preview, commit, cancel: () => true })} curves={curves} histogram={null} /></TooltipProvider>);
    fireEvent.click(screen.getByLabelText(/Curve point 2,/));
    const input = screen.getByRole('textbox', { name: CURVE_EDIT_COPY.outputLabel });
    fireEvent.pointerDown(input, { pointerId: 1, clientX: 30, button: 0 });
    fireEvent.pointerMove(input, { pointerId: 1, clientX: 50, buttons: 1 });
    fireEvent.pointerMove(input, { pointerId: 1, clientX: 70, buttons: 1 });
    expect(preview).toHaveBeenCalledTimes(2);
    expect(commit).not.toHaveBeenCalled();
    fireEvent.pointerUp(input, { pointerId: 1 });
    fireEvent.lostPointerCapture(input, { pointerId: 1 });
    expect(commit).toHaveBeenCalledOnce();
    expect(preview.mock.calls.at(-1)?.[0]).toMatchObject({ value: expect.arrayContaining([expect.objectContaining({ id: 'mid', y: 0.51 })]) });
  });

  it('retains a stable selected point through keyboard edits after sorting', () => {
    const curves = defaultCurveMap();
    curves.value = [
      { id: 'low', x: 0, y: 0 },
      { id: 'selected', x: 0.45, y: 0.5 },
      { id: 'other', x: 0.48, y: 0.5 },
      { id: 'high', x: 1, y: 1 },
    ];
    const onPreview = vi.fn();
    render(<TooltipProvider><CurvesWidget createGesture={curveGesture(onPreview)} curves={curves} histogram={null} /></TooltipProvider>);
    const selected = screen.getByLabelText(/Curve point 2,/);
    fireEvent.focus(selected);
    // Cross the neighbouring point: selection is keyed by id, so the next
    // edit still targets “selected” after normalization reorders the array.
    fireEvent.keyDown(selected, { key: 'ArrowRight', shiftKey: true });
    const keyboardResult = onPreview.mock.calls[onPreview.mock.calls.length - 1]?.[0];
    expect(keyboardResult.value.find((point: { id?: string }) => point.id === 'selected')?.x).toBeCloseTo(0.45 + 10 / 255);
    // A 2D point intentionally exposes a button, not a misleading scalar slider.
    expect(selected.getAttribute('role')).toBe('button');
    expect(selected.hasAttribute('aria-valuenow')).toBe(false);
  });

  it('keeps both ids and keyboard focus when a point reaches equality before crossing', () => {
    const curves = defaultCurveMap();
    curves.value = [
      { id: 'low', x: 0, y: 0 },
      { id: 'selected', x: 0.5 - 10 / 255, y: 0.5 },
      { id: 'neighbour', x: 0.5, y: 0.5 },
      { id: 'high', x: 1, y: 1 },
    ];
    const onPreview = vi.fn();
    const view = render(<TooltipProvider><CurvesWidget createGesture={curveGesture(onPreview)} curves={curves} histogram={null} /></TooltipProvider>);
    const selected = screen.getByLabelText(/Curve point 2,/);
    selected.focus();
    fireEvent.focus(selected);
    fireEvent.keyDown(selected, { key: 'ArrowRight', shiftKey: true });
    const atEquality = onPreview.mock.calls[onPreview.mock.calls.length - 1]?.[0].value as Array<{ id: string; x: number; y: number }>;
    expect(atEquality.map((point) => point.id)).toEqual(['low', 'selected', 'neighbour', 'high']);
    expect(atEquality[1]!.x).toBeLessThan(atEquality[2]!.x);
    view.rerender(<TooltipProvider><CurvesWidget createGesture={curveGesture(onPreview)} curves={{ ...curves, value: atEquality }} histogram={null} /></TooltipProvider>);
    expect(document.activeElement?.getAttribute('role')).toBe('button');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    const crossed = onPreview.mock.calls[onPreview.mock.calls.length - 1]?.[0].value as Array<{ id: string; x: number; y: number }>;
    expect(crossed.map((point) => point.id)).toEqual(['low', 'neighbour', 'selected', 'high']);
    expect(crossed.find((point) => point.id === 'selected')!.x).toBeGreaterThan(crossed.find((point) => point.id === 'neighbour')!.x);
  });

  it('keeps focus on a selected point that begins at an x=0 collision and crosses', () => {
    const curves = defaultCurveMap();
    curves.value = [
      { id: 'low', x: 0, y: 0 },
      { id: 'selected', x: 0, y: 0.5 },
      { id: 'neighbour', x: 0.01, y: 0.5 },
      { id: 'high', x: 1, y: 1 },
    ];
    const onPreview = vi.fn();
    const view = render(<TooltipProvider><CurvesWidget createGesture={curveGesture(onPreview)} curves={curves} histogram={null} /></TooltipProvider>);
    const selected = screen.getByLabelText(/Curve point 2,/);
    selected.focus();
    fireEvent.focus(selected);
    fireEvent.keyDown(selected, { key: 'ArrowRight', shiftKey: true });
    const crossed = onPreview.mock.calls[onPreview.mock.calls.length - 1]?.[0].value as Array<{ id: string; x: number; y: number }>;
    expect(crossed.map((point) => point.id)).toEqual(['low', 'neighbour', 'selected', 'high']);
    view.rerender(<TooltipProvider><CurvesWidget createGesture={curveGesture(onPreview)} curves={{ ...curves, value: crossed }} histogram={null} /></TooltipProvider>);
    expect(document.activeElement?.getAttribute('role')).toBe('button');
    expect(document.activeElement?.getAttribute('aria-label')).toContain('Curve point 3');
  });

  it('gives the point input and output fields the shared focus ring', () => {
    // These two used to spell their focus state `focus:outline-none
    // focus:ring-1 focus:ring-accent`. That is not the treatment the rest of
    // the product uses: it removes the browser outline, draws a 1 px ring in
    // place of `.focus-ring`'s 2 px inset plus halo, fires on mouse focus as
    // well as keyboard, and has no forced-colors fallback — so in Windows High
    // Contrast the field ended up with no focus indication at all.
    const curves = defaultCurveMap();
    curves.value = [{ id: 'low', x: 0, y: 0 }, { id: 'mid', x: 0.5, y: 0.5 }, { id: 'high', x: 1, y: 1 }];
    render(<TooltipProvider><CurvesWidget createGesture={curveGesture()} curves={curves} histogram={null} /></TooltipProvider>);
    fireEvent.focus(screen.getByLabelText(/Curve point 2,/));
    for (const label of ['Curve point input', 'Curve point output']) {
      const field = screen.getByLabelText(label);
      expect(field.className.split(' ')).toContain('focus-ring');
      expect(field.className).not.toContain('focus:ring-1');
      expect(field.className).not.toContain('focus:outline-none');
    }
  });

  it('restores the native numeric draft on Escape without committing it', () => {
    useEditorStore.getState().newDocument(40, 30, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('curves');
    const layerId = useEditorStore.getState().activeLayerId!;
    const nodeId = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
    const original = defaultCurveMap();
    original.value = [{ id: 'low', x: 0, y: 0 }, { id: 'mid', x: 0.5, y: 0.5 }, { id: 'high', x: 1, y: 1 }];
    useEditorStore.getState().setEffectParam(layerId, nodeId, 'curves', original);
    useEditorStore.getState().clearHistory();
    const currentCurves = () => useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!
      .effects.find(node => node.id === nodeId)!.params.curves as ReturnType<typeof defaultCurveMap>;
    function Control() {
      useEditorStore(state => state.document);
      const gestures = useEffectDraftGesture(layerId, nodeId);
      return <CurvesWidget createGesture={gestures.parameter('curves')} curves={currentCurves()} histogram={null} />;
    }
    const { container } = render(<TooltipProvider><Control /></TooltipProvider>);
    fireEvent.focus(screen.getByLabelText(/Curve point 2,/));
    const input = screen.getByLabelText('Curve point input');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '178.5' } });
    expect(currentCurves().value.find(point => point.id === 'mid')?.x).toBe(0.7);
    expect(useEditorStore.getState().effectDraft?.phase).toBe('active');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(currentCurves()).toEqual(original);
    expect(useEditorStore.getState().effectDraft).toBeNull();
    expect(historySize()).toBe(0);
    fireEvent.blur(input);
    expect(currentCurves()).toEqual(original);
    expect(container.querySelectorAll('[role="slider"]')).toHaveLength(0);
  });

  function realCurvesFixture() {
    vi.stubGlobal('PointerEvent', class extends MouseEvent {
      readonly pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
    });
    useEditorStore.getState().newDocument(40, 30, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('curves');
    const layerId = useEditorStore.getState().activeLayerId!;
    const nodeId = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
    const original = defaultCurveMap();
    original.value = [{ id: 'low', x: 0, y: 0 }, { id: 'mid', x: 0.5, y: 0.5 }, { id: 'high', x: 1, y: 1 }];
    useEditorStore.getState().setEffectParam(layerId, nodeId, 'curves', original);
    useEditorStore.getState().clearHistory();
    const currentCurves = () => useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!
      .effects.find(node => node.id === nodeId)!.params.curves as ReturnType<typeof defaultCurveMap>;
    function Control() {
      useEditorStore(state => state.document);
      const gestures = useEffectDraftGesture(layerId, nodeId);
      return <CurvesWidget createGesture={gestures.parameter('curves')} curves={currentCurves()} histogram={null} />;
    }
    const view = render(<TooltipProvider><Control /></TooltipProvider>);
    fireEvent.focus(screen.getByLabelText(/Curve point 2,/));
    return { currentCurves, original, view };
  }

  it('keeps taking typed numbers in a focused field after a scrub on it', () => {
    const { currentCurves } = realCurvesFixture();
    const input = screen.getByLabelText('Curve point input') as HTMLInputElement;
    act(() => { input.focus(); });
    fireEvent.pointerDown(input, { pointerId: 1, clientX: 30, button: 0 });
    fireEvent.pointerMove(input, { pointerId: 1, clientX: 50, buttons: 1 });
    fireEvent.pointerUp(input, { pointerId: 1 });
    fireEvent.lostPointerCapture(input, { pointerId: 1 });
    expect(document.activeElement).toBe(input);
    expect(useEditorStore.getState().effectDraft).toBeNull();
    const afterScrub = historySize();

    fireEvent.change(input, { target: { value: '178.5' } });
    expect(input.value).toBe('178.5');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(currentCurves().value.find(point => point.id === 'mid')?.x).toBe(0.7);
    expect(useEditorStore.getState().effectDraft).toBeNull();
    expect(historySize()).toBe(afterScrub + 1);
  });

  it('cancels an open numeric draft when Curves goes away', () => {
    const { currentCurves, original, view } = realCurvesFixture();
    const input = screen.getByLabelText('Curve point input');
    act(() => { input.focus(); });
    fireEvent.change(input, { target: { value: '178.5' } });
    expect(useEditorStore.getState().effectDraft?.phase).toBe('active');
    view.unmount();
    expect(useEditorStore.getState().effectDraft).toBeNull();
    expect(currentCurves()).toEqual(original);
    expect(historySize()).toBe(0);
  });
});

// UX9 recorded the panel ToggleGroup sites as not-done: they stayed at the
// primitive's `h-7 min-w-7` (28 px) on a coarse pointer, against the 44 px floor
// the dialog sites opted into. Each sits in a free-height row, so the opt-in
// costs no fixed-height budget — and a group added here later has to opt in too.
describe('ToneWidgets coarse-pointer targets', () => {
  it('opts every one of its toggle groups into the 44px floor', () => {
    const source = readFileSync('src/ui/panels/properties/ToneWidgets.tsx', 'utf8');
    const groups = source.split('<ToggleGroup').slice(1);

    expect(groups.length).toBe(2);
    for (const group of groups) {
      expect(group.slice(0, group.indexOf('/>'))).toContain('coarse="floor"');
    }
  });
});


describe('Tone widget plain copy', () => {
  it('says Clip, names the histogram source plainly and drops the composite jargon', () => {
    expect([LEVELS_INLINE_COPY.clampInput, LEVELS_INLINE_COPY.clampOutput]).toEqual(['Clip input', 'Clip output']);
    expect(HISTOGRAM_SOURCE_TOOLTIP).toBe('Read from this layer with its adjustments, not the whole picture');
    expect(LEVELS_INLINE_COPY.compositeSource).toBe('Whole picture after adjustments');
    expect(LEVELS_INLINE_COPY.edit).not.toContain('…');
    expect(CURVE_EDIT_COPY.help).not.toContain('1/255');
    expect(HISTOGRAM_SOURCE_LABEL).toBe('This layer after adjustments');
  });
});

describe('Curve presets and the point limit', () => {
  function curvesFixture(pointCount = 2) {
    useEditorStore.getState().newDocument(40, 30, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('curves');
    const layerId = useEditorStore.getState().activeLayerId!;
    const nodeId = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
    const currentCurves = () => useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!
      .effects.find(node => node.id === nodeId)!.params.curves as ReturnType<typeof defaultCurveMap>;
    if (pointCount > 2) {
      const value = Array.from({ length: pointCount }, (_, index) => ({ x: index / (pointCount - 1), y: index / (pointCount - 1) }));
      useEditorStore.getState().setEffectParam(layerId, nodeId, 'curves', { ...currentCurves(), value });
    }
    useEditorStore.getState().clearHistory();
    function Control() {
      useEditorStore(state => state.document);
      const gestures = useEffectDraftGesture(layerId, nodeId);
      return <CurvesWidget createGesture={gestures.parameter('curves')} curves={currentCurves()} histogram={null} />;
    }
    render(<TooltipProvider><Control /></TooltipProvider>);
    return { currentCurves };
  }

  it('offers only directional presets, with no Reset entry beside the Reset channel button', async () => {
    curvesFixture();
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: CURVE_EDIT_COPY.presets }));
    const names = screen.getAllByRole('option').map(option => option.textContent);
    expect(names).not.toContain('Reset');
    expect(names).toEqual([CURVE_EDIT_COPY.presetPlaceholder, 'More contrast', 'Lighten midtones', 'Darken midtones', 'Faded blacks']);
    expect(CURVE_PRESETS.map(preset => preset.value)).toEqual(['contrast', 'lighten', 'darken', 'fade']);
  });

  it('keeps Add point focusable at 64 points, names the limit and adds nothing', async () => {
    const { currentCurves } = curvesFixture(64);
    expect(currentCurves().value).toHaveLength(64);
    const add = screen.getByRole('button', { name: new RegExp(`^${CURVE_EDIT_COPY.add}`) });
    expect(add.hasAttribute('disabled')).toBe(false);
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.getAttribute('aria-label')).toContain(CURVE_EDIT_COPY.addLimit);
    add.focus();
    expect(document.activeElement).toBe(add);
    const user = userEvent.setup();
    await user.keyboard('{Enter}');
    await user.click(add);
    expect(currentCurves().value).toHaveLength(64);
    expect(historySize()).toBe(0);
  });

  it('renders the empty histogram placeholder on Alpha even when nodeId supplies an RGB input histogram', async () => {
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
    try {
      useEditorStore.getState().newDocument(40, 30, 'transparent');
      useEditorStore.getState().addEffectToActiveLayer('curves');
      const layerId = useEditorStore.getState().activeLayerId!;
      const nodeId = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
      const captureCurveInput = vi.fn(() => ({
        width: 2,
        height: 2,
        data: new Uint8Array([
          40, 80, 120, 255,
          90, 140, 190, 255,
          160, 200, 240, 255,
          20, 60, 100, 255,
        ]),
      }));
      useEditorStore.getState().setResourceBridge({ captureCurveInput } as unknown as LayerResourceBridge);
      function Control() {
        useEditorStore(state => state.document);
        const gestures = useEffectDraftGesture(layerId, nodeId);
        const current = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!
          .effects.find(node => node.id === nodeId)!.params.curves as ReturnType<typeof defaultCurveMap>;
        return <CurvesWidget nodeId={nodeId} createGesture={gestures.parameter('curves')} curves={current} histogram={null} />;
      }
      render(<TooltipProvider><Control /></TooltipProvider>);
      const histogramGroup = () => document.querySelector(`[aria-label="${CURVE_EDIT_COPY.inputHistogram}"]`)!;

      await waitFor(() => expect(histogramGroup().querySelector('path[stroke="var(--graph-red)"]')).not.toBeNull());
      expect(histogramGroup().querySelector('rect')).toBeNull();

      const user = userEvent.setup();
      await user.click(screen.getByRole('combobox', { name: CURVE_EDIT_COPY.channel }));
      await user.click(screen.getByRole('option', { name: 'Alpha' }));

      expect(histogramGroup().querySelector('rect')).not.toBeNull();
      expect(histogramGroup().querySelector('path[stroke="var(--graph-red)"]')).toBeNull();
      expect(histogramGroup().querySelector('path[stroke="var(--graph-green)"]')).toBeNull();
      expect(histogramGroup().querySelector('path[stroke="var(--graph-blue)"]')).toBeNull();
      expect(histogramGroup().querySelector('path[stroke="var(--graph-guide)"]')?.getAttribute('d')).toBe('M0 178 L256 178');
    } finally {
      useEditorStore.getState().setResourceBridge(null);
      vi.unstubAllGlobals();
    }
  });
});

describe('Levels endpoint numeric controls', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
    useEditorStore.getState().setDocument(null);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('types an endpoint and resets the pair with a single undoable reset button', () => {
    const editor = levelsFixture();
    const input = screen.getByRole('spinbutton', { name: 'Input black value' });
    const reset = screen.getByRole('button', { name: LEVELS_INLINE_COPY.resetInput }) as HTMLButtonElement;
    expect(reset.getAttribute('aria-disabled')).toBe('true');
    expect(reset.querySelector('svg')).not.toBeNull();
    fireEvent.change(input, { target: { value: '51' } });
    fireEvent.blur(input);
    expect(editor.levels().value.lowInput).toBe(0.2);
    expect(historySize()).toBe(1);
    expect(reset.getAttribute('aria-disabled')).toBe('false');
    expect(screen.getByRole('button', { name: LEVELS_INLINE_COPY.resetOutput }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(reset);
    expect(editor.levels().value.lowInput).toBe(0);
    expect(editor.levels().value.highInput).toBe(1);
    expect(historySize()).toBe(2);
    act(() => useEditorStore.getState().undo());
    expect(editor.levels().value.lowInput).toBe(0.2);
  });
});

describe('Levels inline number fields', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  // The four endpoints are typed as 0-255 levels and stored as 0-1; Gamma is typed as stored.
  it.each([
    ['Input black', 'lowInput', 38.25, 0.15], ['Gamma', 'gamma', 1.45, 1.45], ['Input white', 'highInput', 216.75, 0.85],
    ['Output black', 'lowOutput', 25.5, 0.1], ['Output white', 'highOutput', 229.5, 0.9],
  ] as const)('edits %s through one reversible native gesture', (label, field, typed, value) => {
    const editor = levelsFixture();
    const original = editor.levels();
    const fieldLabel = LEVELS_INLINE_COPY.fields[field];
    const input = screen.getByRole('spinbutton', { name: fieldLabel + ' value' });
    fireEvent.change(input, { target: { value: String(typed) } });
    expect(editor.levels()).toEqual(original);
    expect(historySize()).toBe(0);
    fireEvent.blur(input);
    expect(editor.levels().value[field]).toBe(value);
    expect(editor.begin).toHaveBeenCalledOnce();
    expect(editor.commit).toHaveBeenCalledOnce();
    expect(historySize()).toBe(1);
    expect(screen.getByRole('slider', { name: fieldLabel }).getAttribute('aria-valuenow')).toBe(String(value));
    act(() => useEditorStore.getState().undo());
    expect(editor.levels()).toEqual(original);
  });

  it('edits Alpha inline without changing Value or the other channels', async () => {
    const editor = levelsFixture();
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Levels channel' }));
    await user.click(screen.getByRole('option', { name: 'Alpha' }));
    const original = editor.levels();
    const input = screen.getByRole('spinbutton', { name: LEVELS_INLINE_COPY.fields.lowInput + ' value' });
    fireEvent.change(input, { target: { value: '63.75' } });
    fireEvent.blur(input);
    expect(editor.levels().alpha.lowInput).toBe(0.25);
    expect(editor.levels().value).toEqual(original.value);
    expect(editor.levels().red).toEqual(original.red);
    expect(editor.levels().green).toEqual(original.green);
    expect(editor.levels().blue).toEqual(original.blue);
    expect(historySize()).toBe(1);
    act(() => useEditorStore.getState().undo());
    expect(editor.levels()).toEqual(original);
  });

  it('shows stored endpoints as 0-255 levels: black input 0.2 reads 51', () => {
    const editor = levelsFixture();
    act(() => useEditorStore.getState().setEffectParam(editor.layerId, editor.nodeId, 'levels', {
      ...editor.levels(), value: { ...editor.levels().value, lowInput: 0.2, gamma: 1.3, highOutput: 0.5 },
    }));
    const value = (field: keyof typeof LEVELS_INLINE_COPY.fields) =>
      (screen.getByRole('spinbutton', { name: LEVELS_INLINE_COPY.fields[field] + ' value' }) as HTMLInputElement).value;
    expect(value('lowInput')).toBe('51');
    expect(value('highInput')).toBe('255');
    expect(value('gamma')).toBe('1.3');
    expect(value('lowOutput')).toBe('0');
    expect(value('highOutput')).toBe('127.5');
  });

  it('keeps the stored number exact when the 0-255 field rounds its display', () => {
    const editor = levelsFixture();
    act(() => useEditorStore.getState().setEffectParam(editor.layerId, editor.nodeId, 'levels', {
      ...editor.levels(), value: { ...editor.levels().value, lowInput: 0.123456789 },
    }));
    const input = screen.getByRole('spinbutton', { name: LEVELS_INLINE_COPY.fields.lowInput + ' value' }) as HTMLInputElement;
    expect(input.value).toBe('31.5');
    input.focus();
    useEditorStore.getState().clearHistory();
    fireEvent.blur(input);
    expect(historySize()).toBe(0);
    expect(editor.levels().value.lowInput).toBe(0.123456789);
  });

  it('clamps typed endpoints to the other endpoint and Escape keeps the original', async () => {
    const editor = levelsFixture();
    const input = screen.getByRole('spinbutton', { name: 'Input black value' });
    fireEvent.change(input, { target: { value: '300' } });
    fireEvent.blur(input);
    expect(editor.levels().value.lowInput).toBe(1);
    input.focus();
    fireEvent.change(input, { target: { value: '51' } });
    await userEvent.setup().keyboard('{Escape}');
    expect(editor.levels().value.lowInput).toBe(1);
    expect(historySize()).toBe(1);
  });
});

describe('Levels histogram input markers and pre-Levels input histogram', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
    vi.stubGlobal('PointerEvent', class extends MouseEvent {
      readonly pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
    });
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument(null);
  });

  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  function mockMarkerTrackWidth(width = 200) {
    const track = document.querySelector<HTMLElement>('[data-levels-markers="true"]');
    expect(track).not.toBeNull();
    vi.spyOn(track!, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width, height: 16, right: width, bottom: 16, x: 0, y: 0, toJSON() {},
    });
    return track!;
  }

  it('moves a marker by the pointer’s travel when it is held off-centre', () => {
    const editor = levelsFixture();
    mockMarkerTrackWidth(200);
    const white = screen.getByRole('slider', { name: 'Input white marker' });
    fireEvent.pointerDown(white, { pointerId: 1, clientX: 195, button: 0 });
    fireEvent.pointerMove(white, { pointerId: 1, clientX: 185 });
    expect(editor.levels().value.highInput).toBe(242 / 255);
    fireEvent.pointerUp(white, { pointerId: 1 });
  });

  it('drags black, gamma, and white markers through one gesture and History entry each, with Escape restoring pre-drag state', () => {
    const editor = levelsFixture();
    mockMarkerTrackWidth(200);

    const black = screen.getByRole('slider', { name: 'Input black marker' });
    const gamma = screen.getByRole('slider', { name: 'Gamma marker' });
    const white = screen.getByRole('slider', { name: 'Input white marker' });

    // Drag Input black to 20% (40 / 200): preview writes 0 History until pointerUp.
    fireEvent.pointerDown(black, { pointerId: 1, clientX: 0, button: 0 });
    fireEvent.pointerMove(black, { pointerId: 1, clientX: 20 });
    fireEvent.pointerMove(black, { pointerId: 1, clientX: 40 });
    expect(editor.levels().value.lowInput).toBeCloseTo(0.2, 5);
    expect(historySize()).toBe(0);
    fireEvent.pointerUp(black, { pointerId: 1 });
    expect(historySize()).toBe(1);
    expect(editor.begin).toHaveBeenCalledTimes(1);
    expect(editor.commit).toHaveBeenCalledTimes(1);

    // Drag Input white to 80% (160 / 200): one more History entry.
    fireEvent.pointerDown(white, { pointerId: 2, clientX: 200, button: 0 });
    fireEvent.pointerMove(white, { pointerId: 2, clientX: 160 });
    expect(editor.levels().value.highInput).toBeCloseTo(0.8, 5);
    expect(historySize()).toBe(1);
    fireEvent.pointerUp(white, { pointerId: 2 });
    expect(historySize()).toBe(2);

    // Drag Gamma left to 0.35 (70 / 200): 0.25 of [0.2, 0.8] -> gamma = log(0.25)/log(0.5) = 2.0 (brightens midtones).
    fireEvent.pointerDown(gamma, { pointerId: 3, clientX: 100, button: 0 });
    fireEvent.pointerMove(gamma, { pointerId: 3, clientX: 70 });
    expect(editor.levels().value.gamma).toBeCloseTo(2, 4);
    expect(historySize()).toBe(2);
    fireEvent.pointerUp(gamma, { pointerId: 3 });
    expect(historySize()).toBe(3);

    // Shaded clip bands outside [0.2, 0.8] are drawn on the histogram graph.
    expect(document.querySelector('[data-levels-shade="low"]')).not.toBeNull();
    expect(document.querySelector('[data-levels-shade="high"]')).not.toBeNull();

    // Drag Input black and cancel with Escape: restores 0.2 and writes 0 History.
    fireEvent.pointerDown(black, { pointerId: 4, clientX: 40, button: 0 });
    fireEvent.pointerMove(black, { pointerId: 4, clientX: 80 });
    expect(editor.levels().value.lowInput).toBeCloseTo(0.4, 5);
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(black, { pointerId: 4 });
    expect(editor.levels().value.lowInput).toBeCloseTo(0.2, 5);
    expect(historySize()).toBe(3);

    // One Undo reverts only the gamma drag.
    act(() => useEditorStore.getState().undo());
    expect(editor.levels().value.gamma).toBeCloseTo(1, 5);
    expect(editor.levels().value.highInput).toBeCloseTo(0.8, 5);
  });

  it('takes a handle off-centre without a jump, reads whole levels, and ignores a one-pixel shake', () => {
    const editor = levelsFixture();
    mockMarkerTrackWidth(200);
    const black = screen.getByRole('slider', { name: 'Input black marker' });
    fireEvent.pointerDown(black, { pointerId: 1, clientX: 8, button: 0 });
    fireEvent.pointerMove(black, { pointerId: 1, clientX: 9 });
    expect(editor.levels().value.lowInput).toBe(0);
    fireEvent.pointerMove(black, { pointerId: 1, clientX: 18 });
    expect(editor.levels().value.lowInput).toBe(13 / 255);
    expect(black.getAttribute('aria-valuetext')).toBe('13');
    fireEvent.pointerUp(black, { pointerId: 1 });
    expect(historySize()).toBe(1);
  });

  it('takes the handle nearest the pointer when two overlap', () => {
    const editor = levelsFixture();
    act(() => useEditorStore.getState().setEffectParam(editor.layerId, editor.nodeId, 'levels', {
      ...editor.levels(), value: { ...editor.levels().value, lowInput: 0.5, highInput: 0.55 },
    }));
    mockMarkerTrackWidth(200);
    const black = screen.getByRole('slider', { name: 'Input black marker' });
    const white = screen.getByRole('slider', { name: 'Input white marker' });
    for (const handle of [black, white]) expect(handle.className).toMatch(/\bh-6 w-6\b/);
    fireEvent.pointerDown(white, { pointerId: 1, clientX: 99, button: 0 });
    expect(document.activeElement).toBe(black);
    fireEvent.pointerMove(black, { pointerId: 1, clientX: 79 });
    expect(editor.levels().value.lowInput).toBeCloseTo(0.4, 5);
    expect(editor.levels().value.highInput).toBe(0.55);
    fireEvent.pointerUp(black, { pointerId: 1 });
  });

  it('names a changed row brighter and double-click on the name resets it in one step', () => {
    const editor = levelsFixture();
    act(() => useEditorStore.getState().setEffectParam(editor.layerId, editor.nodeId, 'levels', {
      ...editor.levels(), value: { ...editor.levels().value, highOutput: 0.8 },
    }));
    useEditorStore.getState().clearHistory();
    const name = screen.getByRole('button', { name: 'Reset Output white' });
    expect(name.hasAttribute('data-edited')).toBe(true);
    expect(screen.getByRole('button', { name: 'Reset Output black' }).hasAttribute('data-edited')).toBe(false);
    expect(screen.getByRole('slider', { name: 'Output white' }).getAttribute('aria-valuetext')).toBe('204');
    fireEvent.doubleClick(name);
    expect(editor.levels().value.highOutput).toBe(1);
    expect(historySize()).toBe(1);
  });

  it('moves an endpoint slider one whole level per arrow key', () => {
    const editor = levelsFixture();
    const slider = editor.slider('Input black');
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    expect(editor.levels().value.lowInput).toBeCloseTo(1 / 255, 8);
  });

  it('Auto fits black and white of the chosen channel to the tones coming in, keeps gamma, and is one Undo step', async () => {
    useEditorStore.getState().newDocument(40, 30, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('levels');
    const layerId = useEditorStore.getState().activeLayerId!;
    const effect = () => useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!;
    const nodeId = effect().id;
    const levels = () => effect().params.levels as ReturnType<typeof defaultLevelsMap>;
    useEditorStore.getState().setEffectParam(layerId, nodeId, 'levels', { ...levels(), value: { ...levels().value, gamma: 1.4 } });
    useEditorStore.getState().setResourceBridge({
      captureCurveInput: () => ({ width: 2, height: 1, data: new Uint8Array([51, 51, 51, 255, 204, 204, 204, 255]) }),
    } as unknown as LayerResourceBridge);
    useEditorStore.getState().clearHistory();
    function Control() {
      useEditorStore(state => state.document);
      const gestures = useEffectDraftGesture(layerId, nodeId);
      return <LevelsWidget nodeId={nodeId} createGesture={gestures.parameter('levels')} histogram={null} levels={levels()} onSet={() => undefined} />;
    }
    render(<TooltipProvider><Control /></TooltipProvider>);
    const auto = screen.getByRole('button', { name: LEVELS_INLINE_COPY.auto });
    // Before the photo is read there is nothing to fit.
    expect(auto.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(auto);
    expect(historySize()).toBe(0);
    await waitFor(() => expect(auto.getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(auto);
    expect(levels().value).toMatchObject({ lowInput: 0.2, highInput: 0.8, gamma: 1.4 });
    expect(levels().red).toMatchObject({ lowInput: 0, highInput: 1 });
    expect(historySize()).toBe(1);
    fireEvent.click(auto);
    expect(historySize()).toBe(1);
    act(() => useEditorStore.getState().undo());
    expect(levels().value).toMatchObject({ lowInput: 0, highInput: 1 });
  });

  it('keeps the midtones visible behind the editor when a white background fills the last bin', async () => {
    const bins = (fill: (index: number) => number) => Uint32Array.from({ length: 256 }, (_, index) => fill(index));
    const values = bins(index => index === 255 ? 10000 : index === 100 ? 100 : 0);
    const histogram: HistogramData = { bins: 256, luminance: values, red: values, green: values, blue: values, max: 10000, sampleCount: 10100 };
    const { container } = render(<TooltipProvider><LevelsWidget createGesture={() => null} histogram={histogram} levels={defaultLevelsMap()} onSet={() => undefined} /></TooltipProvider>);
    const line = container.querySelector('svg[viewBox="0 0 256 56"] path[fill="none"]')!.getAttribute('d')!;
    expect(line).toContain('L100.39 0.00');
    expect(line).toContain('L256.00 0.00');
  });

  it('clamps black and white markers without crossing and guards gamma on zero span', () => {
    const editor = levelsFixture();
    act(() => useEditorStore.getState().setEffectParam(editor.layerId, editor.nodeId, 'levels', {
      ...editor.levels(), value: { ...editor.levels().value, lowInput: 0.2, gamma: 1.5, highInput: 0.6 },
    }));
    useEditorStore.getState().clearHistory();
    mockMarkerTrackWidth(200);

    // Drag Input black past highInput (0.6 -> 120 px) to 180 px: clamps cleanly to 0.6.
    const black = screen.getByRole('slider', { name: 'Input black marker' });
    fireEvent.pointerDown(black, { pointerId: 1, clientX: 40, button: 0 });
    fireEvent.pointerMove(black, { pointerId: 1, clientX: 180 });
    expect(editor.levels().value.lowInput).toBeCloseTo(0.6, 5);
    // The held handle rises above white by z-index; moving it in the page would drop the pointer.
    expect([...document.querySelectorAll('[data-levels-marker]')].map(handle => handle.getAttribute('data-levels-marker')))
      .toEqual(['gamma', 'lowInput', 'highInput']);
    expect(editor.levels().value.lowInput).toBeLessThanOrEqual(editor.levels().value.highInput);
    fireEvent.pointerUp(black, { pointerId: 1 });
    expect(historySize()).toBe(1);

    // With lowInput === highInput === 0.6, dragging Gamma must not divide by zero or produce NaN.
    const gamma = screen.getByRole('slider', { name: 'Gamma marker' });
    fireEvent.pointerDown(gamma, { pointerId: 2, clientX: 120, button: 0 });
    fireEvent.pointerMove(gamma, { pointerId: 2, clientX: 160 });
    fireEvent.pointerUp(gamma, { pointerId: 2 });
    expect(Number.isFinite(editor.levels().value.gamma)).toBe(true);
    expect(editor.levels().value.gamma).toBeCloseTo(1.5, 5);
  });

  it('steps markers from the keyboard with one undoable gesture and cancels on Escape', () => {
    const editor = levelsFixture();
    const black = screen.getByRole('slider', { name: 'Input black marker' });
    black.focus();
    fireEvent.keyDown(black, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyUp(black, { key: 'ArrowRight' });
    expect(editor.levels().value.lowInput).toBeCloseTo(10 / 255, 5);
    expect(historySize()).toBe(1);

    fireEvent.keyDown(black, { key: 'ArrowRight', shiftKey: true });
    expect(editor.levels().value.lowInput).toBeCloseTo(20 / 255, 5);
    fireEvent.keyDown(black, { key: 'Escape' });
    fireEvent.keyUp(black, { key: 'ArrowRight' });
    expect(editor.levels().value.lowInput).toBeCloseTo(10 / 255, 5);
    expect(historySize()).toBe(1);
  });

  it('renders the pre-Levels input histogram when nodeId is provided and stays anchored across commits', async () => {
    useEditorStore.getState().newDocument(40, 30, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('levels');
    const doc = useEditorStore.getState().document!;
    const layerId = doc.activeLayerId!;
    const nodeId = doc.layers.find((layer) => layer.id === layerId)!.effects[0]!.id;
    useEditorStore.getState().clearHistory();

    // Pre-Levels input has a single narrow mid-tone spike at 100/255 (never stretched by Levels).
    const preLevelsPixels = new Uint8Array([100, 100, 100, 255, 100, 100, 100, 255]);
    const captureCurveInput = vi.fn(() => ({ width: 2, height: 1, data: preLevelsPixels }));
    useEditorStore.getState().setResourceBridge({ captureCurveInput } as unknown as LayerResourceBridge);

    // Post-Levels prop histogram simulates a stretched/clipped output at bin 255.
    const postLevelsHistogram: HistogramData = {
      bins: 256,
      luminance: new Uint32Array(256).fill(0).map((_, i) => (i === 255 ? 20 : 0)),
      red: new Uint32Array(256).fill(0).map((_, i) => (i === 255 ? 20 : 0)),
      green: new Uint32Array(256).fill(0).map((_, i) => (i === 255 ? 20 : 0)),
      blue: new Uint32Array(256).fill(0).map((_, i) => (i === 255 ? 20 : 0)),
      max: 20,
      sampleCount: 20,
    };

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    function Control() {
      const current = useEditorStore((state) => state.document)!;
      const gestures = useEffectDraftGesture(layerId, nodeId);
      const levels = current.layers.find((l) => l.id === layerId)!.effects.find((e) => e.id === nodeId)!.params.levels as ReturnType<typeof defaultLevelsMap>;
      return <LevelsWidget
        nodeId={nodeId}
        createGesture={gestures.parameter('levels')}
        histogram={postLevelsHistogram}
        levels={levels}
        onSet={(next) => useEditorStore.getState().setEffectParam(layerId, nodeId, 'levels', next)}
      />;
    }

    const { container } = render(<TooltipProvider><Control /></TooltipProvider>);
    act(() => { while (rafCallbacks.length) rafCallbacks.shift()!(0); });
    expect(captureCurveInput).toHaveBeenCalledWith(layerId, nodeId);

    const primaryPaths = () => [...container.querySelectorAll('svg[viewBox="0 0 256 56"] path')]
      .map(path => path.getAttribute('d'));
    const beforeCommit = primaryPaths();
    // Pre-Levels histogram peaks around x = (100/255)*256 ≈ 100.39, NOT at bin 255.
    expect(beforeCommit.some(d => d?.includes('100.39 0.00'))).toBe(true);
    expect(beforeCommit.some(d => d?.includes('256.00 0.00'))).toBe(false);

    // Pull Input white down via the white marker and commit.
    mockMarkerTrackWidth(200);
    const white = screen.getByRole('slider', { name: 'Input white marker' });
    fireEvent.pointerDown(white, { pointerId: 1, clientX: 200, button: 0 });
    fireEvent.pointerMove(white, { pointerId: 1, clientX: 160 });
    fireEvent.pointerUp(white, { pointerId: 1 });
    act(() => { while (rafCallbacks.length) rafCallbacks.shift()!(0); });

    // Histogram stays anchored to the pre-Levels input tones after commit.
    expect(primaryPaths()).toEqual(beforeCommit);
  });
});
