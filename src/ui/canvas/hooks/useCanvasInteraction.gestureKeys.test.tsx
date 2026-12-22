// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect, useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { useGlobalKeymap } from '@/lib/shell/keymap';
import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { rasterizePolygon } from '@/model/Selection';
import { type LayerResourceBridge, useEditorStore, type EditorState } from '@/state/editorStore';
import type { CanvasInteraction } from './interactionTypes';
import {
  useCanvasInteraction, useCanvasInteractionState, type CanvasInteractionPorts,
} from './useCanvasInteraction';

// Keys pressed while a canvas gesture is still in flight: the polygon lasso
// draft, a Text tool placement drag, and a Move tool drag.

function Canvas({ beginInlineTextPlacement, compositor = null, guides = false, initialInteraction = null, rulers = guides, showToast = vi.fn() }: {
  readonly beginInlineTextPlacement?: CanvasInteractionPorts['beginInlineTextPlacement'];
  readonly compositor?: Compositor | null;
  readonly guides?: boolean;
  readonly initialInteraction?: CanvasInteraction | null;
  readonly rulers?: boolean;
  readonly showToast?: CanvasInteractionPorts['showToast'];
}) {
  const state = useCanvasInteractionState();
  const { setInteraction } = state;
  useLayoutEffect(() => { if (initialInteraction) setInteraction(initialInteraction); }, [initialInteraction, setInteraction]);
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(null);
  const ports: CanvasInteractionPorts = {
    state, containerRef,
    compositorRef: useRef(compositor), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: editor.activeTool,
    activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor,
    showRulers: rulers, showGuides: guides, snapToGuides: false,
    openImageInDocumentTab: async () => undefined, showToast, setCursor: editor.setCursor,
    beginInlineTextEdit: () => false, commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
    beginInlineTextPlacement,
    inlineTextEdit: null, showZoomReadout: vi.fn(), setViewport: editor.setViewport,
    zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide,
    deleteGuide: editor.deleteGuide, applySelection: editor.applySelection,
    previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange,
    executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor,
    recordPickedColor: editor.recordPickedColor, activeRasterLayer: activeLayerOf,
  };
  const handlers = useCanvasInteraction(ports);
  const draft = state.interaction;
  return (
    <section
      aria-label="Canvas"
      data-crop={draft?.type === 'crop' ? JSON.stringify({ angle: draft.angle ?? 0, rect: draft.rect, drawHorizon: !!draft.drawHorizon, horizon: !!draft.horizon }) : undefined}
      data-cursor={handlers.cursorClass}
      data-interaction={draft?.type ?? 'none'}
      data-vertices={draft?.type === 'lasso' ? draft.points.length : 0}
      onClick={handlers.onCanvasClick}
      onDoubleClick={handlers.onCanvasDoubleClick}
      onPointerDown={handlers.onPointerDown}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={handlers.endPointer}
      onPointerCancel={handlers.endPointer}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

function openCanvas(activeTool: EditorState['activeTool'], beginInlineTextPlacement?: CanvasInteractionPorts['beginInlineTextPlacement'], compositor?: Compositor) {
  useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Gesture keys'));
  useEditorStore.getState().updateToolOptions({ lassoMode: 'polygon', selectionMode: 'replace', featherRadius: 0 });
  // The editor keymap is suspended while the Project Hub is open.
  useEditorStore.setState({ activeTool, hubOpen: false, experienceMode: 'pro', viewport: { zoom: 1, panX: 0, panY: 0 } });
  render(<Canvas beginInlineTextPlacement={beginInlineTextPlacement} compositor={compositor} />);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  canvas.releasePointerCapture = vi.fn();
  return canvas;
}

type Position = readonly [number, number];

function pointer(canvas: HTMLElement, type: 'pointerdown' | 'pointermove' | 'pointerup', [clientX, clientY]: Position) {
  fireEvent(canvas, Object.assign(new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons: type === 'pointerup' ? 0 : 1, detail: 0,
  }), { pointerId: 1, pointerType: 'mouse' }));
}

function click(canvas: HTMLElement, point: Position) {
  pointer(canvas, 'pointerdown', point);
  pointer(canvas, 'pointerup', point);
  fireEvent.click(canvas, { detail: 1, clientX: point[0], clientY: point[1] });
}

function key(init: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => { window.dispatchEvent(event); });
  return event;
}

function bridgeRecorder() {
  return {
    createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
    flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
    copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(), replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
    applyCoverage: vi.fn<LayerResourceBridge['applyCoverage']>(), applyCoverageRegion: vi.fn(), applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
    applySelectionCoverage: vi.fn<NonNullable<LayerResourceBridge['applySelectionCoverage']>>(() => true),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null), captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
}

const undoLabels = () => useEditorStore.getState().history.undoStack.map(({ label }) => label);
const corners = [[10, 10], [50, 10], [50, 50], [10, 50]] as const;

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setResourceBridge(null);
});

describe('Backspace in a polygon lasso draft', () => {
  it('removes the last point, and Enter then commits the shorter polygon', () => {
    const canvas = openCanvas('lasso');
    corners.forEach((point) => click(canvas, point));
    expect(canvas.dataset.vertices).toBe('4');

    expect(key({ key: 'Backspace' }).defaultPrevented).toBe(true);
    expect(canvas.dataset.vertices).toBe('3');
    expect(undoLabels()).toEqual([]);

    key({ key: 'Enter' });
    expect(canvas.dataset.vertices).toBe('0');
    expect(undoLabels()).toEqual(['Polygon lasso select']);
    const expected = rasterizePolygon(corners.slice(0, 3).map(([x, y]) => ({ x, y })), { width: 100, height: 100, antialias: true });
    expect(useEditorStore.getState().document?.selection?.data).toEqual(expected.data);
  });

  it('keeps the double-click finish working after a point is removed', () => {
    const canvas = openCanvas('lasso');
    corners.forEach((point) => click(canvas, point));
    key({ key: 'Delete' });
    expect(canvas.dataset.vertices).toBe('3');
    // The second click of a double-click lands on the last accepted vertex.
    pointer(canvas, 'pointerdown', corners[2]);
    pointer(canvas, 'pointerup', corners[2]);
    fireEvent.click(canvas, { detail: 2, clientX: corners[2][0], clientY: corners[2][1] });
    expect(canvas.dataset.vertices).toBe('0');
    expect(undoLabels()).toEqual(['Polygon lasso select']);
  });

  it('abandons the draft at the last point without editing the document', () => {
    const canvas = openCanvas('lasso');
    const before = useEditorStore.getState().document;
    click(canvas, corners[0]);
    expect(canvas.dataset.vertices).toBe('1');
    key({ key: 'Backspace' });
    expect(canvas.dataset.interaction).toBe('none');
    expect(useEditorStore.getState().document).toBe(before);
    expect(undoLabels()).toEqual([]);
  });
});

describe('Text tool placement drag', () => {
  it('Escape mid-drag cancels the box, and the release opens nothing', () => {
    const begin = vi.fn();
    const canvas = openCanvas('text', begin);
    pointer(canvas, 'pointerdown', [10, 10]);
    pointer(canvas, 'pointermove', [60, 40]);
    expect(canvas.dataset.interaction).toBe('text-placement');
    expect(key({ key: 'Escape' }).defaultPrevented).toBe(true);
    expect(canvas.releasePointerCapture).toHaveBeenCalledWith(1);
    pointer(canvas, 'pointerup', [60, 40]);
    expect(begin).not.toHaveBeenCalled();
  });

  it('a tool switch mid-drag drops the box, and the release opens nothing', () => {
    const begin = vi.fn();
    const canvas = openCanvas('text', begin);
    pointer(canvas, 'pointerdown', [10, 10]);
    pointer(canvas, 'pointermove', [60, 40]);
    act(() => { useEditorStore.getState().setActiveTool('brush'); });
    expect(canvas.dataset.interaction).toBe('none');
    pointer(canvas, 'pointerup', [60, 40]);
    expect(begin).not.toHaveBeenCalled();
  });

  it('still opens a box on an ordinary release', () => {
    const begin = vi.fn();
    const canvas = openCanvas('text', begin);
    pointer(canvas, 'pointerdown', [10, 10]);
    pointer(canvas, 'pointermove', [60, 40]);
    pointer(canvas, 'pointerup', [60, 40]);
    expect(begin).toHaveBeenCalledTimes(1);
  });
});

describe('Keys during a Move tool drag', () => {
  it('ArrowRight mid-drag does not nudge: the release records one Move layer that Undo reverses', () => {
    const canvas = openCanvas('move');
    const before = useEditorStore.getState().document;
    pointer(canvas, 'pointerdown', [50, 50]);
    pointer(canvas, 'pointermove', [60, 55]);

    expect(key({ key: 'ArrowRight' }).defaultPrevented).toBe(true);
    expect(undoLabels()).toEqual([]);

    pointer(canvas, 'pointerup', [60, 55]);
    expect(undoLabels()).toEqual(['Move layer']);
    expect(activeLayerOf(useEditorStore.getState().document)?.offset).toEqual({ x: 10, y: 5 });

    act(() => useEditorStore.getState().undo());
    expect(activeLayerOf(useEditorStore.getState().document)?.offset).toEqual(activeLayerOf(before)?.offset);
    expect(undoLabels()).toEqual([]);
  });

  it('Alt+Backspace mid-drag adds no History entry', () => {
    const canvas = openCanvas('move');
    const bridge = bridgeRecorder();
    useEditorStore.setState({ resourceBridge: bridge });
    pointer(canvas, 'pointerdown', [50, 50]);
    pointer(canvas, 'pointermove', [60, 55]);

    expect(key({ key: 'Backspace', altKey: true }).defaultPrevented).toBe(true);
    expect(undoLabels()).toEqual([]);
    expect(bridge.applyCoverage).not.toHaveBeenCalled();
    expect(bridge.applySelectionCoverage).not.toHaveBeenCalled();

    pointer(canvas, 'pointerup', [60, 55]);
    expect(undoLabels()).toEqual(['Move layer']);
  });

  it('Alt+Backspace with no drag still fills the layer', () => {
    openCanvas('move');
    const bridge = bridgeRecorder();
    useEditorStore.setState({ resourceBridge: bridge });
    key({ key: 'Backspace', altKey: true });
    expect(undoLabels()).toEqual(['Fill with Foreground Color']);
  });
});


describe('Keys pressed while a stroke is still being painted', () => {
  // Smudge reads the layer's pixels from the compositor when the press starts.
  const smudgeCompositor = () => {
    const data = new Uint8Array(100 * 100 * 4).fill(128);
    return { readLayerPixelsSrgb: () => ({ width: 100, height: 100, data }), isContextLost: () => false } as unknown as Compositor;
  };
  const strokeTools = ['brush', 'pencil', 'eraser', 'dodgeBurn', 'sponge', 'liquify', 'smudge'] as const;

  function startStroke(tool: (typeof strokeTools)[number]) {
    const canvas = openCanvas(tool, undefined, tool === 'smudge' ? smudgeCompositor() : undefined);
    const bridge = bridgeRecorder();
    useEditorStore.setState({ resourceBridge: bridge, toolOptions: { ...useEditorStore.getState().toolOptions, brushSmoothing: 0 } });
    const before = useEditorStore.getState().document;
    pointer(canvas, 'pointerdown', [20, 20]);
    pointer(canvas, 'pointermove', [40, 30]);
    pointer(canvas, 'pointermove', [60, 40]);
    expect(bridge.copyLayer).toHaveBeenCalledTimes(1);
    const backupId = bridge.copyLayer.mock.calls[0]![1] as string;
    return { canvas, bridge, before, backupId };
  }

  it.each(strokeTools)('Escape mid-stroke on %s puts the pixels back and the release records nothing', (tool) => {
    const { canvas, bridge, before, backupId } = startStroke(tool);
    expect(key({ key: 'Escape' }).defaultPrevented).toBe(true);
    expect(bridge.restoreLayer).toHaveBeenCalledWith(backupId, before!.activeLayerId);
    expect(bridge.disposeBackup).toHaveBeenCalledWith(backupId);
    expect(canvas.releasePointerCapture).toHaveBeenCalledWith(1);
    pointer(canvas, 'pointerup', [60, 40]);
    expect(undoLabels()).toEqual([]);
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('Escape mid-stroke on a Quick Mask paint leaves the selection as it was', () => {
    const canvas = openCanvas('brush');
    useEditorStore.setState({ quickMaskActive: true });
    const before = useEditorStore.getState().document;
    pointer(canvas, 'pointerdown', [20, 20]);
    pointer(canvas, 'pointermove', [60, 40]);
    expect(key({ key: 'Escape' }).defaultPrevented).toBe(true);
    pointer(canvas, 'pointerup', [60, 40]);
    expect(undoLabels()).toEqual([]);
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('a Quick Mask paint released without Escape still records one step', () => {
    const canvas = openCanvas('brush');
    useEditorStore.setState({ quickMaskActive: true });
    pointer(canvas, 'pointerdown', [20, 20]);
    pointer(canvas, 'pointermove', [60, 40]);
    pointer(canvas, 'pointerup', [60, 40]);
    expect(undoLabels()).toEqual(['Quick mask paint']);
  });

  it.each([
    { key: 'Delete' },
    { key: 'Backspace', altKey: true },
    { key: 'Backspace', metaKey: true },
    { key: 'Backspace', ctrlKey: true },
  ])('%j mid-stroke changes no pixels; the release records only the stroke', (keys) => {
    const { canvas, bridge } = startStroke('brush');
    act(() => {
      const document = useEditorStore.getState().document!;
      useEditorStore.setState({ document: { ...document, selection: rasterizePolygon(corners.map(([x, y]) => ({ x, y })), { width: 100, height: 100, antialias: false }) } });
    });
    expect(key(keys).defaultPrevented).toBe(true);
    expect(bridge.applyCoverage).not.toHaveBeenCalled();
    expect(bridge.applySelectionCoverage).not.toHaveBeenCalled();
    expect(undoLabels()).toEqual([]);
    pointer(canvas, 'pointerup', [60, 40]);
    expect(undoLabels()).toEqual(['Brush stroke']);
  });

  it('Alt+Backspace after the release still fills, and Escape after it undoes nothing', () => {
    const { canvas, bridge } = startStroke('brush');
    pointer(canvas, 'pointerup', [60, 40]);
    expect(key({ key: 'Escape' }).defaultPrevented).toBe(false);
    expect(bridge.restoreLayer).not.toHaveBeenCalled();
    key({ key: 'Backspace', altKey: true });
    expect(undoLabels()).toEqual(['Brush stroke', 'Fill with Foreground Color']);
  });
});

describe('Guide drags', () => {
  // The photo sits 100 px in from the canvas edge, so the top ruler also runs
  // over the pasteboard to the photo's left.
  function openGuides(guide?: { orientation: 'horizontal' | 'vertical'; position: number }) {
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Guides'));
    const guideId = guide ? useEditorStore.getState().addGuide(guide.orientation, guide.position) : null;
    useEditorStore.setState({ activeTool: 'move', hubOpen: false, experienceMode: 'pro', viewport: { zoom: 1, panX: 100, panY: 100 } });
    render(<Canvas guides />);
    const canvas = screen.getByRole('region', { name: 'Canvas' });
    canvas.setPointerCapture = vi.fn();
    canvas.hasPointerCapture = () => true;
    canvas.releasePointerCapture = vi.fn();
    const history = useEditorStore.getState().history;
    return { canvas, guideId, history };
  }
  const guides = () => useEditorStore.getState().document!.guides.map(({ orientation, position }) => ({ orientation, position }));

  it('keeps a horizontal guide pulled down from the ruler over the pasteboard', () => {
    const { canvas } = openGuides();
    pointer(canvas, 'pointerdown', [60, 10]);
    pointer(canvas, 'pointermove', [60, 150]);
    pointer(canvas, 'pointerup', [60, 150]);
    expect(guides()).toEqual([{ orientation: 'horizontal', position: 50 }]);
  });

  it('moves a horizontal guide dragged with the pointer beside the photo, and deletes it only past the top', () => {
    const { canvas } = openGuides({ orientation: 'horizontal', position: 50 });
    pointer(canvas, 'pointerdown', [150, 150]);
    pointer(canvas, 'pointermove', [80, 160]);
    pointer(canvas, 'pointerup', [80, 160]);
    expect(guides()).toEqual([{ orientation: 'horizontal', position: 60 }]);

    pointer(canvas, 'pointerdown', [150, 160]);
    pointer(canvas, 'pointermove', [150, 90]);
    pointer(canvas, 'pointerup', [150, 90]);
    expect(guides()).toEqual([]);
  });

  it.each([
    ['a guide pulled from the ruler', undefined, [60, 10]],
    ['an existing guide', { orientation: 'horizontal', position: 50 }, [150, 150]],
  ] as const)('Escape cancels %s, and the release changes nothing', (_name, guide, start) => {
    const { canvas, history } = openGuides(guide);
    const before = useEditorStore.getState().document;
    pointer(canvas, 'pointerdown', start);
    pointer(canvas, 'pointermove', [150, 170]);
    expect(key({ key: 'Escape' }).defaultPrevented).toBe(true);
    expect(canvas.releasePointerCapture).toHaveBeenCalledWith(1);
    pointer(canvas, 'pointerup', [150, 170]);
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history).toBe(history);
  });
});

describe('Cmd/Ctrl+V on the canvas', () => {
  function paste(data: { files?: File[]; text?: string }) {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    const files = data.files ?? [];
    Object.defineProperty(event, 'clipboardData', {
      value: {
        files,
        items: files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file })),
        getData: () => data.text ?? '',
      },
    });
    act(() => { document.body.dispatchEvent(event); });
  }

  it('says so in plain words when the clipboard holds no image', () => {
    const showToast = vi.fn();
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Paste'));
    useEditorStore.setState({ activeTool: 'move', hubOpen: false });
    render(<Canvas showToast={showToast} />);
    paste({ text: 'just some words' });
    expect(showToast).toHaveBeenCalledWith('There is no image on the clipboard. Copy an image, then paste again.', 'info');
  });

  it('opens a pasted image without the notice', () => {
    const showToast = vi.fn();
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Paste'));
    useEditorStore.setState({ activeTool: 'move', hubOpen: false });
    render(<Canvas showToast={showToast} />);
    paste({ files: [new File([new Uint8Array(4)], 'shot.png', { type: 'image/png' })] });
    expect(showToast).not.toHaveBeenCalled();
  });
});

describe('Eyedropper drag on a layer mask', () => {
  // Samples a dark grey wherever the Eyedropper reads.
  const darkCompositor = () => ({
    captureCompositeRectSample: (_doc: unknown, rect: { width: number; height: number }) => ({
      width: rect.width, height: rect.height, data: new Uint8Array(rect.width * rect.height * 4).fill(0x20).map((v, i) => (i % 4 === 3 ? 0xff : v)),
    }),
  }) as unknown as Compositor;

  it.each(['foreground', 'background'] as const)('a cancelled %s drag leaves black and white as they were before the press', (target) => {
    const canvas = openCanvas('picker', undefined, darkCompositor());
    const document = useEditorStore.getState().document!;
    document.layers[0]!.hasMask = true;
    // The plain swatches disagree with the mask colours on purpose: light foreground, dark background,
    // while the mask paints black (the defaults after Reset Colors).
    act(() => useEditorStore.setState({
      activeEditTarget: { kind: 'mask', layerId: document.activeLayerId! }, maskForegroundWhite: false,
      foregroundColor: '#f2f2f4', backgroundColor: '#17171a',
      toolOptions: { ...useEditorStore.getState().toolOptions, pickerTarget: target, pickerSampleMerged: true, pickerSampleSize: 1 },
    }));
    pointer(canvas, 'pointerdown', [20, 20]);
    // The press previews the sampled dark grey.
    expect(useEditorStore.getState().maskForegroundWhite).toBe(target === 'background');
    fireEvent(canvas, Object.assign(new MouseEvent('pointercancel', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }), { pointerId: 1, pointerType: 'mouse' }));
    expect(useEditorStore.getState()).toMatchObject({ maskForegroundWhite: false, foregroundColor: '#f2f2f4', backgroundColor: '#17171a' });
  });
});

describe('Presses on the rulers', () => {
  // The photo sits at the canvas origin, so the rulers cover its top and left edges.
  function openRulers(activeTool: EditorState['activeTool'], { rulers, guides }: { rulers: boolean; guides: boolean }) {
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Rulers'));
    const bridge = bridgeRecorder();
    useEditorStore.setState({
      activeTool, hubOpen: false, experienceMode: 'pro', viewport: { zoom: 1, panX: 0, panY: 0 }, resourceBridge: bridge,
      toolOptions: { ...useEditorStore.getState().toolOptions, brushSmoothing: 0, selectionMode: 'replace', featherRadius: 0 },
    });
    render(<Canvas guides={guides} rulers={rulers} />);
    const canvas = screen.getByRole('region', { name: 'Canvas' });
    canvas.setPointerCapture = vi.fn();
    canvas.hasPointerCapture = () => true;
    canvas.releasePointerCapture = vi.fn();
    return { canvas, bridge, before: useEditorStore.getState().document };
  }
  function drag(canvas: HTMLElement, from: Position, to: Position) {
    pointer(canvas, 'pointerdown', from);
    pointer(canvas, 'pointermove', to);
    pointer(canvas, 'pointerup', to);
  }

  it.each([
    ['brush', 'the top ruler with guides hidden', false, [60, 10]],
    ['brush', 'the left ruler with guides hidden', false, [10, 60]],
    ['brush', 'the corner box', true, [10, 10]],
    ['marquee', 'the top ruler with guides hidden', false, [60, 10]],
    ['move', 'the left ruler with guides hidden', false, [10, 60]],
    ['marquee', 'the corner box', true, [10, 10]],
  ] as const)('%s pressed on %s changes nothing', (tool, _where, guides, start) => {
    const { canvas, bridge, before } = openRulers(tool, { rulers: true, guides });
    drag(canvas, start, [70, 70]);
    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(undoLabels()).toEqual([]);
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('with the rulers hidden the same press still paints', () => {
    const { canvas } = openRulers('brush', { rulers: false, guides: false });
    drag(canvas, [60, 10], [70, 70]);
    expect(undoLabels()).toEqual(['Brush stroke']);
  });
});

describe('Crop Draw Horizon and a straightened crop', () => {
  const box = { x: 20, y: 20, w: 60, h: 60 };
  function openCrop(initial: { angle?: number; drawHorizon?: boolean; rect?: { x: number; y: number; w: number; h: number } }) {
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Crop keys'));
    useEditorStore.setState({ activeTool: 'crop', hubOpen: false, experienceMode: 'pro', viewport: { zoom: 1, panX: 0, panY: 0 } });
    const interaction: CanvasInteraction = { type: 'crop', start: { x: 20, y: 20 }, current: { x: 80, y: 80 }, rect: box, ...initial };
    render(<Canvas initialInteraction={interaction} />);
    const canvas = screen.getByRole('region', { name: 'Canvas' });
    canvas.setPointerCapture = vi.fn();
    canvas.hasPointerCapture = () => true;
    canvas.releasePointerCapture = vi.fn();
    return canvas;
  }
  const crop = (canvas: HTMLElement) => canvas.dataset.crop
    ? JSON.parse(canvas.dataset.crop) as { angle: number; rect: { x: number; y: number; w: number; h: number }; drawHorizon: boolean; horizon: boolean }
    : null;

  it('Escape mid-line puts the angle back and keeps the box; the next Escape leaves Draw Horizon; the third discards', () => {
    const canvas = openCrop({ angle: 0.05, drawHorizon: true });
    pointer(canvas, 'pointerdown', [30, 50]);
    pointer(canvas, 'pointermove', [70, 60]);
    expect(crop(canvas)?.horizon).toBe(true);
    expect(crop(canvas)?.angle).toBe(0.05);

    expect(key({ key: 'Escape' }).defaultPrevented).toBe(true);
    expect(canvas.releasePointerCapture).toHaveBeenCalledWith(1);
    expect(crop(canvas)).toEqual({ angle: 0.05, rect: box, drawHorizon: true, horizon: false });
    pointer(canvas, 'pointerup', [70, 60]);
    expect(crop(canvas)).toEqual({ angle: 0.05, rect: box, drawHorizon: true, horizon: false });

    key({ key: 'Escape' });
    expect(crop(canvas)).toEqual({ angle: 0.05, rect: box, drawHorizon: false, horizon: false });

    key({ key: 'Escape' });
    expect(crop(canvas)).toBeNull();
  });

  it.each([
    { name: 'a cancelled pointer', interrupt: (canvas: HTMLElement) => fireEvent(canvas, Object.assign(new MouseEvent('pointercancel', {
      bubbles: true, cancelable: true, clientX: 70, clientY: 60, button: 0, buttons: 0,
    }), { pointerId: 1, pointerType: 'mouse' })) },
    { name: 'the window losing focus', interrupt: () => act(() => { window.dispatchEvent(new Event('blur')); }) },
    { name: 'a tool switch', interrupt: (canvas: HTMLElement) => {
      act(() => useEditorStore.setState({ activeTool: 'brush' }));
      pointer(canvas, 'pointerup', [70, 60]);
    } },
  ])('an interrupted line ($name) puts back the angle it started with', ({ interrupt }) => {
    const canvas = openCrop({ angle: 0.05, drawHorizon: true });
    pointer(canvas, 'pointerdown', [30, 50]);
    pointer(canvas, 'pointermove', [70, 60]);
    interrupt(canvas);
    expect(crop(canvas)?.angle).toBe(0.05);
    expect(crop(canvas)?.horizon).toBe(false);
    expect(crop(canvas)?.rect).toEqual(box);
  });

  it('holds the photo still under a horizon line and adds the line to the angle on release', () => {
    const canvas = openCrop({ angle: 0.05, drawHorizon: true });
    pointer(canvas, 'pointerdown', [30, 50]);
    pointer(canvas, 'pointermove', [70, 60]);
    expect(crop(canvas)?.angle).toBe(0.05);
    pointer(canvas, 'pointerup', [70, 60]);
    expect(crop(canvas)?.angle).toBeCloseTo(0.05 - Math.atan2(10, 40));
    expect(crop(canvas)).toMatchObject({ horizon: false, drawHorizon: false, rect: box });
  });

  it('shows a crosshair, not a resize cursor, over the box edges while Draw Horizon is armed', () => {
    const plain = openCrop({});
    pointer(plain, 'pointermove', [80, 80]);
    expect(plain.dataset.cursor).toContain('cursor-crop-nwse');
    cleanup();

    const canvas = openCrop({ drawHorizon: true });
    pointer(canvas, 'pointermove', [80, 80]);
    expect(canvas.dataset.cursor).toContain('cursor-crosshair');
    expect(canvas.dataset.cursor).not.toContain('cursor-crop-');
  });

  it('Arrow keys slide a straightened crop to the edge without ever shrinking it', () => {
    const angle = 0.2;
    const canvas = openCrop({ angle, rect: { x: 30, y: 30, w: 40, h: 30 } });
    key({ key: 'ArrowRight' });
    const first = crop(canvas)!.rect;
    for (let press = 0; press < 30; press++) key({ key: 'ArrowRight', shiftKey: true });
    for (let press = 0; press < 30; press++) key({ key: 'ArrowLeft', shiftKey: true });
    for (let press = 0; press < 30; press++) key({ key: 'ArrowDown', shiftKey: true });
    const last = crop(canvas)!.rect;
    expect([last.w, last.h]).toEqual([first.w, first.h]);
    for (const corner of [[last.x, last.y], [last.x + last.w, last.y], [last.x, last.y + last.h], [last.x + last.w, last.y + last.h]]) {
      const dx = corner[0]! - 50, dy = corner[1]! - 50;
      const sx = 50 + dx * Math.cos(-angle) - dy * Math.sin(-angle), sy = 50 + dx * Math.sin(-angle) + dy * Math.cos(-angle);
      expect(sx).toBeGreaterThanOrEqual(-1e-6);
      expect(sy).toBeGreaterThanOrEqual(-1e-6);
      expect(sx).toBeLessThanOrEqual(100 + 1e-6);
      expect(sy).toBeLessThanOrEqual(100 + 1e-6);
    }
    // It did travel: the box is no longer where it started.
    expect(last.y).toBeGreaterThan(first.y);
  });
});

describe('Cmd/Ctrl+Z over an unfinished draft', () => {
  const dialogs = {
    toggleCommandPalette: vi.fn(), toggleShortcuts: vi.fn(), openNewDocument: vi.fn(),
    openNewLayer: vi.fn(), openExport: vi.fn(), openMergeDown: vi.fn(), copyEditorHandoffPack: vi.fn(),
  };
  // The app mounts the editor keymap and the canvas together: the keymap owns Undo, the canvas its drafts.
  function Editor({ draft = null }: { readonly draft?: CanvasInteraction | null }) {
    useGlobalKeymap(null, dialogs);
    return <><Canvas initialInteraction={draft} /><input aria-label="Width" type="text" /></>;
  }
  function openEditor(activeTool: EditorState['activeTool'], draft?: CanvasInteraction) {
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Draft undo'));
    useEditorStore.getState().updateToolOptions({ lassoMode: 'polygon', selectionMode: 'replace', featherRadius: 0 });
    useEditorStore.setState({ activeTool, hubOpen: false, experienceMode: 'pro', viewport: { zoom: 1, panX: 0, panY: 0 } });
    // One finished edit underneath, which a draft's Undo must leave alone.
    useEditorStore.getState().addGuide('horizontal', 5);
    render(<Editor draft={draft} />);
    const canvas = screen.getByRole('region', { name: 'Canvas' });
    canvas.setPointerCapture = vi.fn();
    canvas.hasPointerCapture = () => true;
    canvas.releasePointerCapture = vi.fn();
    return { canvas };
  }
  const undo = (init: KeyboardEventInit = { metaKey: true }) => key({ key: 'z', ...init });
  const guides = () => useEditorStore.getState().document!.guides.length;

  it.each([{ metaKey: true }, { ctrlKey: true }])('takes back polygon points one by one with %j, then undoes the edit underneath', (modifier) => {
    const { canvas } = openEditor('lasso');
    corners.slice(0, 2).forEach((point) => click(canvas, point));
    expect(undo(modifier).defaultPrevented).toBe(true);
    expect(canvas.dataset.vertices).toBe('1');
    undo(modifier);
    expect(canvas.dataset.interaction).toBe('none');
    expect(guides()).toBe(1);
    undo(modifier);
    expect(guides()).toBe(0);
  });

  const at = (x: number, y: number) => ({ x, y });
  it.each([
    ['pen', 'pen', { type: 'pen', anchors: [at(10, 10), at(50, 10)], closed: false, cursor: null }],
    ['magneticLasso', 'lasso', { type: 'magneticLasso', anchors: [at(10, 10), at(50, 10)], segments: [[at(10, 10), at(50, 10)]], livePath: [], livePathFallback: false, cursor: null }],
  ] satisfies ReadonlyArray<readonly [string, EditorState['activeTool'], CanvasInteraction]>)('takes back %s points one by one', (type, tool, draft) => {
    openEditor(tool);
    cleanup();
    if (type === 'magneticLasso') useEditorStore.getState().updateToolOptions({ lassoMode: 'magnetic' });
    // Mounting drops a magnetic trace left from another tool, so the draft arrives after it.
    const { rerender } = render(<Editor />);
    rerender(<Editor draft={draft} />);
    const mounted = screen.getByRole('region', { name: 'Canvas' });
    expect(mounted.dataset.interaction).toBe(type);
    undo();
    expect(mounted.dataset.interaction).toBe(type);
    undo();
    expect(mounted.dataset.interaction).toBe('none');
    expect(guides()).toBe(1);
  });

  it('closes the crop box and keeps the edit underneath', () => {
    const { canvas } = openEditor('crop', { type: 'crop', start: at(20, 20), current: at(80, 80), rect: { x: 20, y: 20, w: 60, h: 60 } });
    expect(canvas.dataset.interaction).toBe('crop');
    undo();
    expect(canvas.dataset.interaction).toBe('none');
    expect(guides()).toBe(1);
  });

  it('drops an unfinished transform drag, and the release records nothing', () => {
    const { canvas } = openEditor('transform');
    const before = useEditorStore.getState().document;
    const steps = undoLabels();
    pointer(canvas, 'pointerdown', [50, 50]);
    pointer(canvas, 'pointermove', [70, 60]);
    expect(canvas.dataset.interaction).toBe('transform');
    undo();
    expect(canvas.dataset.interaction).toBe('none');
    pointer(canvas, 'pointerup', [70, 60]);
    expect(useEditorStore.getState().document).toBe(before);
    expect(undoLabels()).toEqual(steps);
  });

  it('a held Cmd+Z stops at the end of the draft; a new press undoes the edit', () => {
    const { canvas } = openEditor('lasso');
    click(canvas, corners[0]);
    undo();
    undo({ metaKey: true, repeat: true });
    undo({ metaKey: true, repeat: true });
    expect(canvas.dataset.interaction).toBe('none');
    expect(guides()).toBe(1);
    undo();
    expect(guides()).toBe(0);
  });

  it('leaves Cmd+Z in a text field to the field', () => {
    const { canvas } = openEditor('lasso');
    corners.slice(0, 2).forEach((point) => click(canvas, point));
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'z', metaKey: true });
    act(() => { screen.getByLabelText('Width').dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(false);
    expect(canvas.dataset.vertices).toBe('2');
    expect(guides()).toBe(1);
  });
});
