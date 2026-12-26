// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLocalFontSessionForTests } from '@/lib/shell/localFontSession';
import { pickReadyShapeByKey } from './ReadyShapesMenu';
import { ToolOptionsBar } from './ToolOptionsBar';
import { createRasterLayer, type Layer, type TextContent } from '@/model/Layer';
import { createVectorFill, createVectorStroke, shapePathFromRect } from '@/model/VectorContent';
import type { ToolOptionsState } from '@/model/EditorValueTypes';
import type { TextDraftLayout } from '@/lib/text/textDraft';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { clearDetachedShapeFrame, framedLayer, madeFrame } from '@/ui/canvas/madeFrame';

const canvasActionsMock = vi.hoisted(() => ({
  inlineTextStyle: null as TextContent | null,
  isCanvasEditActive: vi.fn(() => false),
  showToast: vi.fn(),
  startCropPreview: undefined as undefined | (() => boolean),
  updateInlineTextStyle: undefined as undefined | ((patch: TextDraftLayout) => void),
  focusInlineText: undefined as undefined | (() => void),
}));

vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => canvasActionsMock,
}));
import { TooltipProvider } from '@/ui/primitives';

class ResizeObserverMock {
  static callbacks = new Set<ResizeObserverCallback>();

  constructor(private readonly callback: ResizeObserverCallback) {
    ResizeObserverMock.callbacks.add(callback);
  }

  disconnect() {
    ResizeObserverMock.callbacks.delete(this.callback);
  }

  observe() {}
  unobserve() {}

  static notify(): void {
    for (const callback of ResizeObserverMock.callbacks) {
      callback([], {} as ResizeObserver);
    }
  }
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
  configurable: true,
  value: vi.fn(),
});
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;

const baseline = useEditorStore.getState();
const baselineToolOptions: ToolOptionsState = {
  ...baseline.toolOptions,
  gradientStops: baseline.toolOptions.gradientStops.map((stop) => ({ ...stop })),
};
const baselineViewport = { ...baseline.viewport };
const baselineForeground = baseline.foregroundColor;
const baselineBackground = baseline.backgroundColor;

function freshToolOptions(): ToolOptionsState {
  return {
    ...baselineToolOptions,
    gradientStops: baselineToolOptions.gradientStops.map((stop) => ({ ...stop })),
  };
}

function renderBar(): ReturnType<typeof render> {
  return render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <ToolOptionsBar />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({
    activeTool: 'move',
    backgroundColor: baselineBackground,
    customBrushTips: [],
    customTextStylePresets: [],
    decodedBrushTips: {},
    foregroundColor: baselineForeground,
    lastPickedColor: null,
    quickMaskActive: false,
    savedColors: [],
    toolOptions: freshToolOptions(),
    viewport: { ...baselineViewport },
  });
});

afterEach(() => {
  cleanup();
  clearDetachedShapeFrame();
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({
    activeTool: 'move',
    backgroundColor: baselineBackground,
    customBrushTips: [],
    customTextStylePresets: [],
    decodedBrushTips: {},
    foregroundColor: baselineForeground,
    lastPickedColor: null,
    quickMaskActive: false,
    savedColors: [],
    toolOptions: freshToolOptions(),
    viewport: { ...baselineViewport },
  });
  vi.clearAllMocks();
  canvasActionsMock.inlineTextStyle = null;
  canvasActionsMock.startCropPreview = undefined;
  canvasActionsMock.updateInlineTextStyle = undefined;
  canvasActionsMock.focusInlineText = undefined;
  ResizeObserverMock.callbacks.clear();
  resetLocalFontSessionForTests();
});

describe('preset and specialist controls', () => {
  it('starts the crop frame with the canvas action of the press, not the one it drew with', () => {
    useEditorStore.getState().setDocument(createBlankDocument(240, 160, 'Crop test'));
    useEditorStore.getState().setActiveTool('crop');
    const drawnWith = vi.fn(() => true);
    const atPress = vi.fn(() => true);
    canvasActionsMock.startCropPreview = drawnWith;
    renderBar();
    canvasActionsMock.startCropPreview = atPress;
    fireEvent.click(screen.getByRole('button', { name: 'Reset the crop frame' }));
    expect([drawnWith.mock.calls.length, atPress.mock.calls.length]).toEqual([0, 1]);
  });

  function renderTwoTextLayers() {
    useEditorStore.getState().setDocument(createBlankDocument(240, 160, 'Two text layers test'));
    act(() => useEditorStore.getState().addTextLayer({ color: '#336633', content: 'Second', fontSize: 24, letterSpacing: 2 }));
    const other = useEditorStore.getState().document!.activeLayerId!;
    act(() => useEditorStore.getState().addTextLayer({ color: '#336633', content: 'First', fontSize: 24, letterSpacing: 2 }));
    const picked = useEditorStore.getState().document!.activeLayerId!;
    useEditorStore.getState().setActiveTool('text');
    useEditorStore.setState({ canvasSize: { width: 1200, height: 800, dpr: 1 }, hubOpen: false });
    renderBar();
    // As on the canvas: the press on other text selects it before the picker or field hears of the press.
    const canvas = window.document.body.appendChild(window.document.createElement('div'));
    canvas.addEventListener('pointerdown', () => act(() => useEditorStore.getState().setActiveLayer(other)));
    const text = (id: string) => useEditorStore.getState().document?.layers.find((layer) => layer.id === id)?.text;
    const depth = useEditorStore.getState().history.undoStack.length;
    return { canvas, other, picked, text, added: () => useEditorStore.getState().history.undoStack.length - depth };
  }

  it('drops a scrub whose layer stopped being the selected one, and Undo and Redo carry a finished one', () => {
    const { added, other, picked, text } = renderTwoTextLayers();
    const grip = () => screen.getByRole('slider', { name: 'Text font size value' });
    const pointer = (type: string, clientX: number) => {
      grip().setPointerCapture = vi.fn();
      grip().hasPointerCapture = vi.fn(() => false);
      fireEvent(grip(), new MouseEvent(type, { bubbles: true, button: 0, clientX }));
    };
    const before = useEditorStore.getState().document?.layers;
    pointer('pointerdown', 0);
    pointer('pointermove', 40);
    act(() => useEditorStore.getState().setActiveLayer(other));
    pointer('pointerup', 40);
    expect([text(picked)?.fontSize, text(other)?.fontSize, added()]).toEqual([24, 24, 0]);

    act(() => useEditorStore.getState().setActiveLayer(picked));
    pointer('pointerdown', 0);
    pointer('pointermove', 20);
    pointer('pointermove', 40);
    pointer('pointerup', 40);
    const size = text(picked)!.fontSize;
    expect(size).toBeGreaterThan(24);
    expect(added()).toBe(1);
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document?.layers).toEqual(before);
    act(() => useEditorStore.getState().redo());
    expect(text(picked)?.fontSize).toBe(size);
  });

  it('makes taps of an arrow on a layer figure one step, and none when they come back', () => {
    const { added, picked, text } = renderTwoTextLayers();
    const grip = () => screen.getByRole('slider', { name: 'Text font size value' });
    const tap = (key: string) => { fireEvent.keyDown(grip(), { key }); fireEvent.keyUp(grip(), { key }); };
    act(() => { grip().focus(); });
    tap('ArrowRight'); tap('ArrowRight'); tap('ArrowRight');
    expect([text(picked)?.fontSize, added()]).toEqual([27, 1]);
    tap('Home');
    expect(added()).toBe(2);
    act(() => useEditorStore.getState().undo());
    expect(text(picked)?.fontSize).toBe(27);
    act(() => useEditorStore.getState().undo());
    expect(text(picked)?.fontSize).toBe(24);
    tap('ArrowRight'); tap('ArrowLeft');
    expect([text(picked)?.fontSize, added()]).toEqual([24, 0]);
  });

  it('detaches the canvas shape frame when switching shape kind and re-attaches on clicking back', () => {
    const base = createBlankDocument(240, 160, 'Shape frame test');
    const shapeLayer: Layer = {
      ...createRasterLayer({ id: 'ellipse-1', name: 'Ellipse 1', width: 240, height: 160 }),
      vector: {
        shapes: [{
          id: 'shape-1',
          path: shapePathFromRect('ellipse', { x: 40, y: 40, w: 100, h: 80 }),
          fill: createVectorFill({ color: '#000000', enabled: false }),
          stroke: createVectorStroke({ color: '#000000', enabled: true, width: 12 }),
        }],
      },
    };
    useEditorStore.getState().setDocument({ ...base, layers: [...base.layers, shapeLayer], activeLayerId: shapeLayer.id });
    useEditorStore.setState({
      activeTool: 'shape',
      selectedLayerIds: [shapeLayer.id],
      toolOptions: { ...freshToolOptions(), shapeKind: 'ellipse', shapeLineHeads: 'none' },
      canvasSize: { width: 1200, height: 800, dpr: 1 },
      hubOpen: false,
    });
    renderBar();

    const state = () => useEditorStore.getState();
    expect(framedLayer(state())?.id).toBe(shapeLayer.id);
    expect(madeFrame(state().document, 'shape', state().selectedLayerIds, 1)?.layer.id).toBe(shapeLayer.id);

    fireEvent.click(screen.getByRole('radio', { name: /arrow/i }));
    expect(framedLayer(state())).toBeNull();
    expect(madeFrame(state().document, 'shape', state().selectedLayerIds, 1)).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: /ellipse/i }));
    expect(framedLayer(state())?.id).toBe(shapeLayer.id);
    expect(madeFrame(state().document, 'shape', state().selectedLayerIds, 1)?.layer.id).toBe(shapeLayer.id);

    // A ready shape leaves the tool options as they are, and the row still shows the numbers of the next one to draw.
    const points = () => screen.queryByRole('slider', { name: 'Points' });
    act(() => pickReadyShapeByKey('burst'));
    expect([framedLayer(state()), points()?.getAttribute('aria-valuenow')]).toEqual([null, '16']);
    fireEvent.click(screen.getByRole('radio', { name: /ellipse/i }));
    expect([framedLayer(state())?.id, points()]).toEqual([shapeLayer.id, null]);
  });
});
