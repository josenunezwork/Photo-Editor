// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect, useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { useGlobalKeymap } from '@/lib/shell/keymap';
import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { createSelectionFromMask, rasterizePolygon } from '@/model/Selection';
import { TOOL_DEFINITIONS, type ToolId } from '@/model/toolRegistry';
import { canvasDraftRedoLabel, canvasDraftUndoLabel, undoCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { type LayerResourceBridge, useEditorStore, type EditorState } from '@/state/editorStore';
import { expectEscapeLeavesNoTrace, seedRedoStep } from '@/test/cancelledGesture';
import type { CanvasInteraction, TransformInteraction } from './interactionTypes';
import {
  useCanvasInteraction, useCanvasInteractionState, type CanvasInteractionPorts,
} from './useCanvasInteraction';
import { FileOpenRefusal } from './fileOpenRefusal';
import { guideDragText } from '@/ui/canvas/photoReadoutText';
import { onGuideEditRequest } from '@/ui/canvas/overlay/guideEditRequest';

// Keys pressed while a canvas gesture is still in flight: the polygon lasso
// draft, a Text tool placement drag, and a Move tool drag.

const noStraightLine: NonNullable<CanvasInteractionPorts['straightPaintGesture']> = {
  prepare: () => null, move: vi.fn(), publishing: vi.fn(), settle: vi.fn(), retire: () => false, leave: vi.fn(), shift: vi.fn(),
};

function Canvas({ askStroke, beginInlineTextPlacement, compositor = null, cropCompletion, geometry = vi.fn(), guides = false, initialInteraction = null, openImage = async () => undefined, openFiles, rulers = guides, snap = false, showToast = vi.fn() }: {
  readonly askStroke?: Pick<CanvasInteractionPorts, 'askSpotPointActive' | 'askTakesStroke' | 'drawAskStroke' | 'endAskStroke'>;
  readonly beginInlineTextPlacement?: CanvasInteractionPorts['beginInlineTextPlacement'];
  readonly compositor?: Compositor | null;
  readonly cropCompletion?: CanvasInteractionPorts['cropPreviewCompletionRef'];
  /** Stands in for the geometry executor; Enter then reaches the real `commitCrop`. */
  readonly geometry?: CanvasInteractionPorts['executeManualDocumentGeometry'];
  readonly guides?: boolean;
  readonly initialInteraction?: CanvasInteraction | null;
  readonly openImage?: CanvasInteractionPorts['openImageInDocumentTab'];
  readonly openFiles?: CanvasInteractionPorts['handleCanvasDrop'];
  readonly rulers?: boolean;
  readonly snap?: boolean;
  readonly showToast?: CanvasInteractionPorts['showToast'];
}) {
  const state = useCanvasInteractionState();
  const { setInteraction } = state;
  useLayoutEffect(() => { if (initialInteraction) setInteraction(initialInteraction); }, [initialInteraction, setInteraction]);
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(null);
  const ports: CanvasInteractionPorts = {
    ...askStroke,
    state, containerRef,
    compositorRef: useRef(compositor), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: editor.activeTool,
    activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor,
    showRulers: rulers, showGuides: guides, snapToGuides: snap,
    openImageInDocumentTab: openImage, handleCanvasDrop: openFiles, showToast, setCursor: editor.setCursor,
    beginInlineTextEdit: () => false, commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
    beginInlineTextPlacement,
    inlineTextEdit: null, showZoomReadout: vi.fn(), setViewport: editor.setViewport,
    zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide,
    deleteGuide: editor.deleteGuide, applySelection: editor.applySelection,
    previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange,
    executeManualDocumentGeometry: geometry, commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor,
    recordPickedColor: editor.recordPickedColor, activeRasterLayer: activeLayerOf,
    // The app always passes one, and a mouse stroke then ends by another route than a finger's.
    straightPaintGesture: noStraightLine,
    cropPreviewCompletionRef: cropCompletion ?? {
      current: {
        apply: () => {
          const crop = state.interactionRef.current;
          if (crop?.type === 'crop') handlers.commitCrop(crop.rect, { angle: crop.angle });
          return true;
        },
      },
    },
  };
  const handlers = useCanvasInteraction(ports);
  const draft = state.interaction;
  return (
    <section
      aria-label="Canvas"
      data-crop={draft?.type === 'crop' ? JSON.stringify({ angle: draft.angle ?? 0, rect: draft.rect, drawHorizon: !!draft.drawHorizon, horizon: !!draft.horizon }) : undefined}
      data-cursor={handlers.cursorClass}
      data-interaction={draft?.type ?? 'none'}
      data-guide-drag={state.guideDraft ? guideDragText(state.guideDraft) : undefined}
      data-snap-marks={JSON.stringify(state.guideSnapMarksRef.current?.map(({ position, from, to }) => [position, from, to]) ?? [])}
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

function pointer(canvas: HTMLElement, type: 'pointerdown' | 'pointermove' | 'pointerup', [clientX, clientY]: Position, init: MouseEventInit = {}) {
  fireEvent(canvas, Object.assign(new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons: type === 'pointerup' ? 0 : 1, detail: 0, ...init,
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

// The test page has no PointerEvent; Undo cancels a drag with one, as the browser would.
globalThis.PointerEvent ??= class extends MouseEvent {
  readonly pointerId: number;
  readonly pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
    this.pointerType = init.pointerType ?? '';
  }
} as typeof PointerEvent;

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
  it('a click on a mark of the frame round the words starts new text there', () => {
    const begin = vi.fn();
    openCanvas('text');
    cleanup();
    const before = useEditorStore.getState().document!;
    const at = { x: 10, y: 60 };
    const frame = corners.map(([x, y]) => ({ x, y })) as unknown as TransformInteraction['corners'];
    const pressed: TransformInteraction = {
      type: 'transform', mode: 'rotate', distort: false, layerId: before.activeLayerId!, before, start: at, current: at,
      startRotation: 0, rotation: 0, startCorners: frame, corners: frame, handleIndex: 3, pendingPressClient: at,
    };
    render(<Canvas beginInlineTextPlacement={begin} initialInteraction={pressed} />);
    const canvas = screen.getByRole('region', { name: 'Canvas' });
    canvas.hasPointerCapture = () => false;
    pointer(canvas, 'pointerup', [10, 60]);
    expect(begin).toHaveBeenCalledWith({ ...at, w: 0, h: 0 }, false);
    expect(undoLabels()).toEqual([]);
  });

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
    expect(undoLabels()).toEqual(['Fill with foreground color']);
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
    act(() => { useEditorStore.setState({ resourceBridge: bridge, toolOptions: { ...useEditorStore.getState().toolOptions, brushSmoothing: 0 } }); });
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
    // White paints the selection in; the default black would paint nothing out of an empty one.
    act(() => useEditorStore.setState({ quickMaskActive: true, foregroundColor: '#ffffff' }));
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

  it('a tool, color or opacity changed before the release waits for the next stroke', () => {
    const { canvas, bridge } = startStroke('brush');
    const drawn = bridge.applyCoverageRegion.mock.calls.length;
    act(() => {
      useEditorStore.getState().updateToolOptions({ brushOpacity: 30 });
      useEditorStore.setState({ activeTool: 'eraser', foregroundColor: '#ff00ff' });
    });
    pointer(canvas, 'pointermove', [80, 50]);
    pointer(canvas, 'pointerup', [80, 50]);
    expect(bridge.applyCoverageRegion.mock.calls.length).toBeGreaterThan(drawn);
    // Color, opacity and erase of every frame: the ones the press found.
    expect(new Set(bridge.applyCoverageRegion.mock.calls.map((call) => JSON.stringify(call.slice(7, 10)))).size).toBe(1);
    pointer(canvas, 'pointerdown', [20, 60]);
    pointer(canvas, 'pointerup', [20, 60]);
    expect(undoLabels()).toEqual(['Brush stroke', 'Erase stroke']);
  });

  it('a tool changed before Escape is the one the next stroke uses, though the release never comes', () => {
    const { canvas } = startStroke('brush');
    act(() => { useEditorStore.setState({ activeTool: 'eraser' }); });
    key({ key: 'Escape' });
    pointer(canvas, 'pointerdown', [20, 60]);
    pointer(canvas, 'pointerup', [20, 60]);
    expect(undoLabels()).toEqual(['Erase stroke']);
  });

  it('Alt+Backspace after the release still fills, and Escape after it undoes nothing', () => {
    const { canvas, bridge } = startStroke('brush');
    pointer(canvas, 'pointerup', [60, 40]);
    expect(key({ key: 'Escape' }).defaultPrevented).toBe(false);
    expect(bridge.restoreLayer).not.toHaveBeenCalled();
    key({ key: 'Backspace', altKey: true });
    expect(undoLabels()).toEqual(['Brush stroke', 'Fill with foreground color']);
  });
});

describe('Guide drags', () => {
  // The photo sits 100 px in from the canvas edge, so the top ruler also runs
  // over the pasteboard to the photo's left.
  function openGuides(guide?: { orientation: 'horizontal' | 'vertical'; position: number }, snap = false) {
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Guides'));
    const guideId = guide ? useEditorStore.getState().addGuide(guide.orientation, guide.position) : null;
    useEditorStore.setState({ activeTool: 'move', hubOpen: false, experienceMode: 'pro', viewport: { zoom: 1, panX: 100, panY: 100 } });
    render(<Canvas guides snap={snap} />);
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

  it('leaves a guide where it is when it is only clicked, and drags it from where it was caught', () => {
    const { canvas, history } = openGuides({ orientation: 'horizontal', position: 50 });
    // Caught 4 px below its line.
    pointer(canvas, 'pointerdown', [150, 154]);
    pointer(canvas, 'pointermove', [150, 155]);
    pointer(canvas, 'pointerup', [150, 155]);
    expect(guides()).toEqual([{ orientation: 'horizontal', position: 50 }]);
    expect(useEditorStore.getState().history).toBe(history);

    pointer(canvas, 'pointerdown', [150, 154]);
    pointer(canvas, 'pointermove', [150, 164]);
    pointer(canvas, 'pointerup', [150, 164]);
    expect(guides()).toEqual([{ orientation: 'horizontal', position: 60 }]);
  });

  it('puts a dragged guide on a whole pixel at any zoom', () => {
    const { canvas } = openGuides();
    act(() => { useEditorStore.setState({ viewport: { zoom: 3, panX: 100, panY: 100 } }); });
    pointer(canvas, 'pointerdown', [60, 10]);
    pointer(canvas, 'pointermove', [60, 200]);
    pointer(canvas, 'pointerup', [60, 200]);
    expect(guides()).toEqual([{ orientation: 'horizontal', position: 33 }]);
  });

  it('snaps a guide to the canvas center, says so and marks the line; Alt lets go', () => {
    const { canvas } = openGuides(undefined, true);
    pointer(canvas, 'pointerdown', [60, 10]);
    pointer(canvas, 'pointermove', [60, 153]);
    expect(canvas.dataset.guideDrag).toBe('y 50 px · Canvas center');
    expect(canvas.dataset.snapMarks).toBe('[[50,0,100]]');
    pointer(canvas, 'pointermove', [60, 153], { altKey: true });
    expect(canvas.dataset.guideDrag).toBe('y 53 px');
    expect(canvas.dataset.snapMarks).toBe('[]');
    pointer(canvas, 'pointermove', [60, 153]);
    pointer(canvas, 'pointerup', [60, 153]);
    expect(guides()).toEqual([{ orientation: 'horizontal', position: 50 }]);
  });

  it('says what letting go would do, and deletes a guide put back on the ruler', () => {
    const { canvas } = openGuides({ orientation: 'horizontal', position: 50 });
    pointer(canvas, 'pointerdown', [60, 10]);
    expect(canvas.dataset.guideDrag).toBe('Drag onto the photo');
    pointer(canvas, 'pointerup', [60, 10]);
    expect(guides()).toHaveLength(1);

    // The photo's top now runs under the ruler, so the ruler is inside the photo's own range.
    act(() => { useEditorStore.setState({ viewport: { zoom: 1, panX: 100, panY: 0 } }); });
    pointer(canvas, 'pointerdown', [150, 50]);
    pointer(canvas, 'pointermove', [150, 12]);
    expect(canvas.dataset.guideDrag).toBe('Release to delete');
    pointer(canvas, 'pointerup', [150, 12]);
    expect(guides()).toEqual([]);
  });

  it('opens a double-clicked guide for editing, and leaves other double-clicks alone', () => {
    const edit = vi.fn(() => true);
    const stop = onGuideEditRequest(edit);
    const { canvas, guideId } = openGuides({ orientation: 'horizontal', position: 50 });
    fireEvent.doubleClick(canvas, { clientX: 150, clientY: 180 });
    expect(edit).not.toHaveBeenCalled();
    fireEvent.doubleClick(canvas, { clientX: 150, clientY: 152 });
    expect(edit).toHaveBeenCalledWith(guideId);
    stop();
  });

  it('shows the resize cursor over an idle ruler', () => {
    const { canvas } = openGuides();
    const hover = (point: Position) => pointer(canvas, 'pointermove', point, { buttons: 0 });
    hover([60, 10]);
    expect(canvas.dataset.cursor).toBe('cursor-ns-resize');
    hover([10, 60]);
    expect(canvas.dataset.cursor).toBe('cursor-ew-resize');
    hover([10, 10]);
    expect(canvas.dataset.cursor).not.toMatch(/resize/u);
  });

  it.each([
    ['a guide pulled from the ruler', undefined, [60, 10]],
    ['an existing guide', { orientation: 'horizontal', position: 50 }, [150, 150]],
  ] as const)('Escape cancels %s, and the release changes nothing', (_name, guide, start) => {
    const { canvas } = openGuides(guide);
    seedRedoStep();
    expectEscapeLeavesNoTrace({
      drag: () => { pointer(canvas, 'pointerdown', start); pointer(canvas, 'pointermove', [150, 170]); },
      isLive: () => canvas.dataset.guideDrag !== undefined,
      release: () => { pointer(canvas, 'pointermove', [150, 180]); pointer(canvas, 'pointerup', [150, 180]); },
    });
    expect(canvas.releasePointerCapture).toHaveBeenCalledWith(1);
    expect(canvas.dataset.guideDrag).toBeUndefined();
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

  it('marks the image as pasted, keeps it out of Open Recent, and passes on a refusal', async () => {
    const showToast = vi.fn();
    const openImage = vi.fn(async () => { throw new FileOpenRefusal('Finish the active edit first.'); });
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Paste'));
    useEditorStore.setState({ activeTool: 'move', hubOpen: false });
    render(<Canvas openImage={openImage} showToast={showToast} />);
    paste({ files: [new File([new Uint8Array(4)], 'shot.png', { type: 'image/png' })] });
    expect(openImage).toHaveBeenCalledExactlyOnceWith(expect.any(File), 'place', { recordRecent: false, pasted: true });
    await vi.waitFor(() => expect(showToast).toHaveBeenCalledExactlyOnceWith('Finish the active edit first.', 'error'));
  });

  it('hands over every one of several copied files, and one picture in two formats as one', () => {
    const openImage = vi.fn(async () => undefined);
    const openFiles = vi.fn(async () => undefined);
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Paste'));
    useEditorStore.setState({ activeTool: 'move', hubOpen: false });
    render(<Canvas openFiles={openFiles} openImage={openImage} />);
    const file = (name: string, type: string) => new File([new Uint8Array(4)], name, { type });
    const copied = [file('mug.jpg', 'image/jpeg'), file('lamp.png', 'image/png'), file('prices.pdf', 'application/pdf')];
    paste({ files: copied });
    expect(openFiles).toHaveBeenCalledExactlyOnceWith(copied, []);
    expect(openImage).not.toHaveBeenCalled();
    paste({ files: [file('image.jpg', 'image/jpeg'), file('image.png', 'image/png')] });
    expect(openFiles).toHaveBeenCalledOnce();
    expect(openImage).toHaveBeenCalledOnce();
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

  it.each(['foreground', 'background'] as const)('a cancelled %s drag leaves the mask colors as they were before the press', (target) => {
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
    expect(useEditorStore.getState().maskGrays[target]).toBe('#202020');
    fireEvent(canvas, Object.assign(new MouseEvent('pointercancel', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }), { pointerId: 1, pointerType: 'mouse' }));
    expect(useEditorStore.getState()).toMatchObject({ maskForegroundWhite: false, maskGrays: { foreground: null, background: null }, foregroundColor: '#f2f2f4', backgroundColor: '#17171a' });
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
    ['brush', 'the corner box', true, [10, 10]],
    ['marquee', 'the corner box', true, [10, 10]],
  ] as const)('%s pressed on %s changes nothing', (tool, _where, guides, start) => {
    const { canvas, bridge, before } = openRulers(tool, { rulers: true, guides });
    drag(canvas, start, [70, 70]);
    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(undoLabels()).toEqual([]);
    expect(useEditorStore.getState().document).toBe(before);
  });

  it.each([
    ['brush', [60, 10], 'horizontal'],
    ['move', [10, 60], 'vertical'],
  ] as const)('%s pulls a guide from the ruler while guides are hidden, and brings them back', (tool, start, orientation) => {
    const { canvas, bridge } = openRulers(tool, { rulers: true, guides: false });
    act(() => { useEditorStore.setState({ showGuides: false }); });
    pointer(canvas, 'pointerdown', start);
    expect(useEditorStore.getState().showGuides).toBe(false);
    pointer(canvas, 'pointermove', [70, 70]);
    pointer(canvas, 'pointerup', [70, 70]);
    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(useEditorStore.getState().showGuides).toBe(true);
    expect(useEditorStore.getState().document?.guides).toMatchObject([{ orientation, position: 70 }]);
  });

  it('with the rulers hidden the same press still paints', () => {
    const { canvas } = openRulers('brush', { rulers: false, guides: false });
    drag(canvas, [60, 10], [70, 70]);
    expect(undoLabels()).toEqual(['Brush stroke']);
  });
});

describe('Crop Draw Horizon and a straightened crop', () => {
  const box = { x: 20, y: 20, w: 60, h: 60 };
  const apply = vi.fn(() => true);
  function openCrop(initial: { angle?: number; drawHorizon?: boolean; rect?: { x: number; y: number; w: number; h: number } }) {
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Crop keys'));
    useEditorStore.setState({ activeTool: 'crop', hubOpen: false, experienceMode: 'pro', viewport: { zoom: 1, panX: 0, panY: 0 } });
    const interaction: CanvasInteraction = { type: 'crop', start: { x: 20, y: 20 }, current: { x: 80, y: 80 }, rect: box, ...initial };
    render(<Canvas cropCompletion={{ current: { apply } }} initialInteraction={interaction} />);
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
    // The photo keeps still while the line is traced.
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
    { name: 'a tool switch and back', interrupt: (canvas: HTMLElement) => {
      act(() => useEditorStore.setState({ activeTool: 'brush' }));
      // The box is put away under the brush, and comes back with Crop.
      expect(crop(canvas)).toBeNull();
      pointer(canvas, 'pointerup', [70, 60]);
      act(() => useEditorStore.setState({ activeTool: 'crop' }));
    } },
  ])('an interrupted line ($name) puts back the angle it started with', ({ interrupt }) => {
    const canvas = openCrop({ angle: 0.05, drawHorizon: true });
    pointer(canvas, 'pointerdown', [30, 50]);
    pointer(canvas, 'pointermove', [70, 60]);
    expect(crop(canvas)?.horizon).toBe(true);
    interrupt(canvas);
    expect(crop(canvas)?.angle).toBe(0.05);
    expect(crop(canvas)?.horizon).toBe(false);
    expect(crop(canvas)?.rect).toEqual(box);
  });

  it('a click keeps the crop whole: beside the box, on it, and with the browser taking the pointer away', () => {
    const raw = { x: 0, y: 0, w: 100, h: 100 };
    const canvas = openCrop({ angle: 0.2, rect: raw });
    const before = crop(canvas);
    pointer(canvas, 'pointerdown', [50, 50]);
    pointer(canvas, 'pointerup', [50, 50]);
    expect(crop(canvas)).toEqual(before);
    pointer(canvas, 'pointerdown', [50, 50]);
    pointer(canvas, 'pointermove', [55, 50]);
    key({ key: 'Escape' });
    expect(crop(canvas)).toEqual(before);
    cleanup();

    const small = openCrop({ angle: 0.05 });
    pointer(small, 'pointerdown', [50, 5]);
    pointer(small, 'pointerup', [51, 6]);
    expect(crop(small)).toMatchObject({ angle: 0.05, rect: box });
    pointer(small, 'pointerdown', [50, 50]);
    pointer(small, 'pointermove', [55, 50]);
    fireEvent(small, Object.assign(new MouseEvent('pointercancel', { bubbles: true, cancelable: true, clientX: 55, clientY: 50 }), { pointerId: 1, pointerType: 'mouse' }));
    expect(crop(small)).toMatchObject({ angle: 0.05, rect: box });
  });

  it('a traced line corrects the photo as it is turned now, on release; a click leaves Draw Horizon on', () => {
    const canvas = openCrop({ angle: 0.05, drawHorizon: true });
    pointer(canvas, 'pointerdown', [30, 50]);
    pointer(canvas, 'pointerup', [31, 50]);
    expect(crop(canvas)).toEqual({ angle: 0.05, rect: box, drawHorizon: true, horizon: false });
    pointer(canvas, 'pointerdown', [30, 50]);
    pointer(canvas, 'pointermove', [70, 60]);
    pointer(canvas, 'pointerup', [70, 60]);
    expect(crop(canvas)?.angle).toBeCloseTo(0.05 - Math.atan2(10, 40));
    expect(crop(canvas)).toMatchObject({ rect: box, drawHorizon: false, horizon: false });
  });

  it('turns the photo from anywhere outside the box, keeps the box, and Escape puts the angle back', () => {
    const canvas = openCrop({ rect: box });
    // Above the box and on the photo: a drag there turns it too, and Command draws a new box instead.
    pointer(canvas, 'pointermove', [50, 5]);
    expect(canvas.dataset.cursor).toContain('cursor-rotate-');
    pointer(canvas, 'pointermove', [50, 5], { metaKey: true });
    expect(canvas.dataset.cursor).toBe('cursor-crosshair');
    for (const [start, cursor] of [[[95, 90], 'cursor-rotate-45'], [[120, 50], 'cursor-rotate-0']] as const) {
      pointer(canvas, 'pointermove', start);
      expect(canvas.dataset.cursor).toContain(cursor);
      pointer(canvas, 'pointerdown', start);
      pointer(canvas, 'pointermove', [start[0], start[1] + 8]);
      const turned = crop(canvas)!;
      expect(turned.angle).toBeGreaterThan(0.05);
      expect(turned.rect).toEqual(box);
      key({ key: 'Escape' });
      expect(crop(canvas)).toMatchObject({ angle: 0, rect: box });
      pointer(canvas, 'pointerup', [start[0], start[1] + 8]);
      expect(crop(canvas)).toMatchObject({ angle: 0, rect: box });
    }
    pointer(canvas, 'pointerdown', [120, 50]);
    pointer(canvas, 'pointermove', [120, 90]);
    pointer(canvas, 'pointerup', [120, 90]);
    expect(crop(canvas)?.angle).toBeCloseTo(29.7 * Math.PI / 180);
  });

  it('applies on a double-click inside the box only, and never while Draw Horizon is on', () => {
    const canvas = openCrop({});
    fireEvent.doubleClick(canvas, { clientX: 50, clientY: 5 });
    fireEvent.doubleClick(canvas, { clientX: 140, clientY: 50 });
    expect(apply).not.toHaveBeenCalled();
    fireEvent.doubleClick(canvas, { clientX: 50, clientY: 50 });
    expect(apply).toHaveBeenCalledOnce();
    cleanup();
    apply.mockClear();
    fireEvent.doubleClick(openCrop({ drawHorizon: true }), { clientX: 50, clientY: 50 });
    expect(apply).not.toHaveBeenCalled();
  });

  it('takes a drag inside the untouched whole-photo frame as a new box; a click and Enter leave the frame, and it is no Undo step', async () => {
    const whole = { x: 0, y: 0, w: 100, h: 100 };
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Whole frame'));
    useEditorStore.getState().updateToolOptions({ cropAspectRatio: 'free' });
    useEditorStore.setState({ activeTool: 'crop', hubOpen: false, experienceMode: 'pro', viewport: { zoom: 1, panX: 0, panY: 0 } });
    const geometry = vi.fn();
    render(<Canvas geometry={geometry} initialInteraction={{ type: 'crop', start: { x: 0, y: 0 }, current: { x: 100, y: 100 }, rect: whole }} />);
    const canvas = screen.getByRole('region', { name: 'Canvas' });
    canvas.setPointerCapture = vi.fn();
    canvas.hasPointerCapture = () => true;
    canvas.releasePointerCapture = vi.fn();

    pointer(canvas, 'pointerdown', [30, 30]);
    pointer(canvas, 'pointerup', [30, 30]);
    key({ key: 'Enter' });
    expect(crop(canvas)?.rect).toEqual(whole);
    expect(geometry).not.toHaveBeenCalled();
    expect(canvasDraftUndoLabel()).toBeNull();

    pointer(canvas, 'pointerdown', [30, 30]);
    pointer(canvas, 'pointermove', [70, 60]);
    pointer(canvas, 'pointerup', [70, 60]);
    expect(crop(canvas)?.rect).toEqual({ x: 30, y: 30, w: 40, h: 30 });
    expect(canvasDraftUndoLabel()).toBe('Crop box');
    key({ key: 'Enter' });
    expect(geometry).toHaveBeenCalledExactlyOnceWith({ kind: 'crop', x: 30, y: 30, width: 40, height: 30 });
    // Nothing was cropped, so the box comes back.
    await act(async () => undefined);
    expect(crop(canvas)?.rect).toEqual({ x: 30, y: 30, w: 40, h: 30 });
  });

  it('drawing a new box keeps the photo as turned as it was', () => {
    const canvas = openCrop({ angle: 0.05 });
    pointer(canvas, 'pointerdown', [50, 10]);
    pointer(canvas, 'pointermove', [90, 40]);
    pointer(canvas, 'pointerup', [90, 40]);
    expect(crop(canvas)?.angle).toBe(0.05);
    expect(crop(canvas)?.rect).not.toEqual(box);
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
    ['magneticLasso', 'magneticLasso', { type: 'magneticLasso', anchors: [at(10, 10), at(50, 10)], segments: [[at(10, 10), at(50, 10)]], livePath: [], livePathFallback: false, cursor: null }],
  ] satisfies ReadonlyArray<readonly [string, EditorState['activeTool'], CanvasInteraction]>)('takes back %s points one by one', (type, tool, draft) => {
    openEditor(tool);
    cleanup();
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

  const opacity = () => useEditorStore.getState().document!.layers[0]!.opacity;
  const cropDraft = { type: 'crop' as const, start: at(20, 20), current: at(80, 80), rect: { x: 20, y: 20, w: 60, h: 60 } };

  it('takes back an edit made after the crop box, and the box stays', () => {
    const { canvas } = openEditor('crop', cropDraft);
    key({ key: '5', code: 'Digit5' });
    expect(opacity()).toBe(0.5);
    undo();
    expect({ box: canvas.dataset.interaction, opacity: opacity() }).toEqual({ box: 'crop', opacity: 1 });
    undo();
    expect({ box: canvas.dataset.interaction, guides: guides() }).toEqual({ box: 'none', guides: 1 });
  });

  it('after a crop drag is dropped, the edit made before that drag is the newest', () => {
    const { canvas } = openEditor('crop', cropDraft);
    key({ key: '5', code: 'Digit5' });
    pointer(canvas, 'pointerdown', [50, 50]);
    pointer(canvas, 'pointermove', [55, 55]);
    undo();
    pointer(canvas, 'pointerup', [55, 55]);
    expect({ rect: JSON.parse(canvas.dataset.crop!).rect, opacity: opacity() }).toEqual({ rect: cropDraft.rect, opacity: 0.5 });
    undo();
    expect({ box: canvas.dataset.interaction, opacity: opacity() }).toEqual({ box: 'crop', opacity: 1 });
  });

  it('after Redo takes back the redone edit, not another point', () => {
    const { canvas } = openEditor('lasso');
    act(() => { useEditorStore.getState().undo(); });
    corners.slice(0, 2).forEach((point) => click(canvas, point));
    key({ key: 'z', metaKey: true, shiftKey: true });
    expect(guides()).toBe(1);
    undo();
    expect({ points: canvas.dataset.vertices, guides: guides() }).toEqual({ points: '2', guides: 0 });
  });

  it('takes back points and edits in the reverse of the order they were made', () => {
    const { canvas } = openEditor('lasso');
    click(canvas, corners[0]);
    click(canvas, corners[1]);
    key({ key: '5', code: 'Digit5' });
    // The lasso is not a paint tool, so the digit sets the layer's opacity.
    click(canvas, corners[2]);
    const state = () => [canvas.dataset.vertices, opacity(), guides()];
    expect(state()).toEqual(['3', 0.5, 1]);
    const seen = [];
    for (let press = 0; press < 5; press++) { undo(); seen.push(state()); }
    expect(seen).toEqual([['2', 0.5, 1], ['2', 1, 1], ['1', 1, 1], ['0', 1, 1], ['0', 1, 0]]);
  });

  it.each(['shape', 'gradient', 'marquee', 'freehand'] as const)('drops a %s drag in flight, and the release records nothing', (tool) => {
    const { canvas } = openEditor(tool === 'freehand' ? 'lasso' : tool);
    if (tool === 'freehand') act(() => useEditorStore.getState().updateToolOptions({ lassoMode: 'freehand' }));
    pointer(canvas, 'pointerdown', [20, 20]);
    pointer(canvas, 'pointermove', [50, 30]);
    pointer(canvas, 'pointermove', [60, 60]);
    expect(canvas.dataset.interaction).not.toBe('none');
    undo();
    expect(canvas.dataset.interaction).toBe('none');
    pointer(canvas, 'pointermove', [70, 60]);
    pointer(canvas, 'pointerup', [70, 60]);
    expect({ interaction: canvas.dataset.interaction, guides: guides(), selection: useEditorStore.getState().document!.selection ?? null, steps: undoLabels().length })
      .toEqual({ interaction: 'none', guides: 1, selection: null, steps: 1 });
  });

  // Every tool, by name: a new one fails to compile here until someone says what its press does.
  const pressOf: Record<ToolId, 'drag' | 'click'> = {
    move: 'drag', transform: 'drag', marquee: 'drag', lasso: 'drag', magneticLasso: 'drag', wand: 'click', quickSelect: 'drag', crop: 'drag',
    brush: 'drag', pencil: 'drag', eraser: 'drag', bucket: 'click', gradient: 'drag', clone: 'drag', heal: 'drag', historyBrush: 'drag',
    dodgeBurn: 'drag', sponge: 'drag', blurSharpen: 'drag', smudge: 'drag', liquify: 'drag', text: 'drag', pen: 'drag',
    directSelect: 'drag', shape: 'drag', picker: 'drag', measure: 'drag', zoom: 'drag', hand: 'drag',
  };
  it('knows every tool in the registry', () => {
    expect(Object.keys(pressOf).sort()).toEqual(TOOL_DEFINITIONS.map(({ id }) => id).sort());
  });
  it.each(Object.entries(pressOf).filter(([, kind]) => kind === 'drag').map(([tool]) => tool as ToolId))(
    'Cmd+Z in the middle of a %s drag drops only the drag, and the release records nothing', (tool) => {
      useEditorStore.getState().setResourceBridge(bridgeRecorder());
      const { canvas } = openEditor(tool);
      act(() => useEditorStore.getState().updateToolOptions({ lassoMode: 'freehand' }));
      const before = useEditorStore.getState().document;
      pointer(canvas, 'pointerdown', [30, 30]);
      pointer(canvas, 'pointermove', [50, 40]);
      undo();
      expect({ guides: guides(), interaction: canvas.dataset.interaction }).toEqual({ guides: 1, interaction: 'none' });
      pointer(canvas, 'pointermove', [70, 60]);
      pointer(canvas, 'pointerup', [70, 60]);
      expect({ steps: undoLabels().length, interaction: canvas.dataset.interaction, layers: useEditorStore.getState().document!.layers })
        .toEqual({ steps: 1, interaction: 'none', layers: before!.layers });
      undo();
      expect(guides()).toBe(0);
    });

  it('drops a selection move alone', () => {
    const { canvas } = openEditor('marquee');
    const data = new Float32Array(100 * 100);
    for (let y = 20; y < 60; y += 1) data.fill(1, y * 100 + 20, y * 100 + 60);
    act(() => useEditorStore.getState().setSelectionDirect(createSelectionFromMask(100, 100, data)));
    const bounds = () => useEditorStore.getState().document!.selection?.bounds;
    const steps = undoLabels();
    pointer(canvas, 'pointerdown', [40, 40]);
    pointer(canvas, 'pointermove', [55, 45]);
    undo();
    pointer(canvas, 'pointermove', [60, 45]);
    pointer(canvas, 'pointerup', [60, 45]);
    expect([bounds(), undoLabels()]).toEqual([{ x: 20, y: 20, w: 40, h: 40 }, steps]);
  });

  it('a fill that landed on the press is an edit, so Undo takes it back while the button is still down', () => {
    const { canvas } = openEditor('bucket');
    pointer(canvas, 'pointerdown', [30, 30]);
    act(() => useEditorStore.getState().addGuide('vertical', 9));
    undo();
    expect(guides()).toBe(1);
  });

  it('an edit made in the middle of a drag goes first, and the drag next', () => {
    const { canvas } = openEditor('transform');
    pointer(canvas, 'pointerdown', [50, 50]);
    pointer(canvas, 'pointermove', [70, 60]);
    key({ key: '5', code: 'Digit5' });
    undo();
    expect([opacity(), canvas.dataset.interaction]).toEqual([1, 'transform']);
    undo();
    expect([guides(), canvas.dataset.interaction]).toEqual([1, 'none']);
  });

  const redo = () => key({ key: 'z', metaKey: true, shiftKey: true });
  it('Redo brings a closed crop box back with its size and turn, in order with the edits', () => {
    const { canvas } = openEditor('crop', { ...cropDraft, angle: 12 });
    const box = canvas.dataset.crop;
    undo();
    expect([canvas.dataset.interaction, canvasDraftRedoLabel()]).toEqual(['none', 'Crop box']);
    undo();
    expect([guides(), canvasDraftRedoLabel()]).toEqual([0, null]);
    redo();
    expect([guides(), canvas.dataset.interaction]).toEqual([1, 'none']);
    redo();
    expect(canvas.dataset.crop).toBe(box);
    undo();
    expect([canvas.dataset.interaction, guides()]).toEqual(['none', 1]);
  });

  it('a new edit after the box was closed clears its Redo', () => {
    const { canvas } = openEditor('crop', cropDraft);
    undo();
    key({ key: '5', code: 'Digit5' });
    redo();
    expect([canvas.dataset.interaction, canvasDraftRedoLabel()]).toEqual(['none', null]);
  });

  it('redoes an older brush stroke under its own name from another tool, and keeps the crop box for Crop unless a newer edit cleared it', () => {
    useEditorStore.getState().setResourceBridge(bridgeRecorder());
    const { canvas } = openEditor('brush');
    pointer(canvas, 'pointerdown', [20, 20]);
    pointer(canvas, 'pointermove', [45, 35]);
    pointer(canvas, 'pointerup', [45, 35]);
    const strokeLabel = undoLabels().at(-1)!;
    expect(strokeLabel).toMatch(/brush/i);
    undo();
    expect(useEditorStore.getState().history.redoStack.at(-1)?.label).toBe(strokeLabel);

    act(() => useEditorStore.getState().setActiveTool('crop'));
    pointer(canvas, 'pointerdown', [10, 10]);
    pointer(canvas, 'pointermove', [60, 50]);
    pointer(canvas, 'pointerup', [60, 50]);
    const box = canvas.dataset.crop;
    expect(canvas.dataset.interaction).toBe('crop');
    undo();
    expect([canvas.dataset.interaction, canvasDraftRedoLabel()]).toEqual(['none', 'Crop box']);

    // Leaving Crop hides the box from Redo so the older brush stroke is offered under its own name.
    act(() => useEditorStore.getState().setActiveTool('move'));
    expect([canvasDraftRedoLabel(), useEditorStore.getState().history.redoStack.at(-1)?.label]).toEqual([null, strokeLabel]);
    redo();
    expect([undoLabels().at(-1), canvas.dataset.interaction]).toEqual([strokeLabel, 'none']);

    // Returning to Crop brings the waiting box back on Redo, unless a newer edit cleared it.
    act(() => useEditorStore.getState().setActiveTool('crop'));
    expect(canvasDraftRedoLabel()).toBe('Crop box');
    redo();
    expect([canvas.dataset.interaction, canvas.dataset.crop]).toEqual(['crop', box]);

    undo();
    act(() => useEditorStore.getState().setActiveTool('move'));
    key({ key: '5', code: 'Digit5' });
    act(() => useEditorStore.getState().setActiveTool('crop'));
    expect(canvasDraftRedoLabel()).toBeNull();
    redo();
    expect(canvas.dataset.interaction).toBe('none');
  });

  it.each(['Escape', 'back to the start'])('a crop drag ended by %s is not a newer step than the edit before it', (how) => {
    const { canvas } = openEditor('crop', cropDraft);
    key({ key: '5', code: 'Digit5' });
    pointer(canvas, 'pointerdown', [50, 50]);
    pointer(canvas, 'pointermove', [55, 55]);
    if (how === 'Escape') key({ key: 'Escape' });
    else pointer(canvas, 'pointermove', [50, 50]);
    pointer(canvas, 'pointerup', [50, 50]);
    const label = canvasDraftUndoLabel();
    undo();
    expect({ label, box: canvas.dataset.interaction, opacity: opacity() }).toEqual({ label: null, box: 'crop', opacity: 1 });
  });

  it('a cancelled transform is gone at once, for the label and for a second Undo', () => {
    const { canvas } = openEditor('transform');
    pointer(canvas, 'pointerdown', [50, 50]);
    pointer(canvas, 'pointermove', [70, 60]);
    let seen = [] as unknown[];
    act(() => { seen = [undoCanvasDraft(), canvasDraftUndoLabel(), undoCanvasDraft()]; });
    expect(seen).toEqual([true, null, false]);
  });

  it('Shift+digit sets Flow, but not where the keyboard types "/" or a plain digit with Shift', () => {
    openEditor('brush');
    act(() => useEditorStore.getState().updateToolOptions({ brushFlow: 50, brushOpacity: 80 }));
    const options = () => { const { brushFlow, brushOpacity } = useEditorStore.getState().toolOptions; return [brushFlow, brushOpacity]; };
    key({ key: '#', code: 'Digit3', shiftKey: true });
    expect(options()).toEqual([30, 80]);
    key({ key: '/', code: 'Digit7', shiftKey: true }); // German and Spanish: the Ask key.
    expect(options()).toEqual([30, 80]);
    key({ key: '1', code: 'Digit1', shiftKey: true }); // French: the opacity key.
    expect(options()).toEqual([30, 10]);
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

describe('Ask take-out stroke cancellation', () => {
  function openAskCanvas() {
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Ask stroke'));
    useEditorStore.setState({ activeTool: 'heal', hubOpen: false, experienceMode: 'pro', viewport: { zoom: 1, panX: 0, panY: 0 } });
    const drawAskStroke = vi.fn(), endAskStroke = vi.fn();
    render(<>
      <input aria-label="Ask" />
      <Canvas askStroke={{ askSpotPointActive: () => true, askTakesStroke: () => true, drawAskStroke, endAskStroke }} />
    </>);
    const canvas = screen.getByRole('region', { name: 'Canvas' });
    canvas.setPointerCapture = vi.fn();
    canvas.hasPointerCapture = () => true;
    canvas.releasePointerCapture = vi.fn();
    return { canvas, drawAskStroke, endAskStroke };
  }
  const send = (canvas: HTMLElement, type: 'pointerdown' | 'pointermove' | 'pointerup', [clientX, clientY]: Position, extra: Partial<PointerEventInit> = {}) => {
    fireEvent(canvas, Object.assign(new MouseEvent(type, {
      bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons: type === 'pointerup' ? 0 : 1,
    }), { pointerId: 1, pointerType: 'mouse', isPrimary: true, ...extra }));
  };

  it('Escape mid-stroke cancels it even while focus is in Ask, and releasing sends nothing', () => {
    const { canvas, drawAskStroke, endAskStroke } = openAskCanvas();
    send(canvas, 'pointerdown', [20, 20]);
    send(canvas, 'pointermove', [50, 20]);
    expect(drawAskStroke).toHaveBeenCalledTimes(1);

    const escape = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' });
    act(() => { screen.getByLabelText('Ask').dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(true);
    expect(endAskStroke).toHaveBeenCalledExactlyOnceWith(null);

    send(canvas, 'pointermove', [70, 20]);
    send(canvas, 'pointerup', [70, 20]);
    expect(drawAskStroke).toHaveBeenCalledTimes(1);
    expect(endAskStroke).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('a second finger landing mid-stroke cancels it before pinching', () => {
    const { canvas, drawAskStroke, endAskStroke } = openAskCanvas();
    send(canvas, 'pointerdown', [20, 20], { pointerId: 11, pointerType: 'touch', isPrimary: true });
    send(canvas, 'pointermove', [50, 20], { pointerId: 11, pointerType: 'touch', isPrimary: true });
    expect(drawAskStroke).toHaveBeenCalledTimes(1);

    send(canvas, 'pointerdown', [60, 60], { pointerId: 12, pointerType: 'touch', isPrimary: false });
    expect(endAskStroke).toHaveBeenCalledExactlyOnceWith(null);

    send(canvas, 'pointermove', [55, 25], { pointerId: 11, pointerType: 'touch', isPrimary: true });
    send(canvas, 'pointerup', [55, 25], { pointerId: 11, pointerType: 'touch', isPrimary: true });
    expect(drawAskStroke).toHaveBeenCalledTimes(1);
    expect(endAskStroke).toHaveBeenCalledExactlyOnceWith(null);
  });
});
