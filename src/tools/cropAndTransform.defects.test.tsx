// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef, useLayoutEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { selectCropPreset, selectStraightenTool } from '@/lib/command/cropPresetCommands';
import { maskGeometry } from '@/lib/layer/maskProperties';
import { resizeRectFromHandle } from '@/lib/rect';
import { transformGeometryCopy as copy } from '@/lib/shell/transformGeometryCopy';
import { createBlankDocument, updateLayer } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { sessionCropRatio, useCropSession } from '@/tools/cropSession';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import {
  quadCentroid,
  transformCorners,
  type LocalPoint,
} from '@/ui/canvas/geometry/rectTransform';
import type { CanvasInteraction } from '@/ui/canvas/hooks/interactionTypes';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from '@/ui/canvas/hooks/useCanvasInteraction';
import { CropActionStrip, type CropPreviewCompletion } from '@/ui/canvas/overlay/CropActionStrip';
import { cropActionStripCopy } from '@/ui/canvas/overlay/cropActionStripCopy';
import { LayerTransformFields } from '@/ui/layout/LayerTransformFields';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

const baseline = useEditorStore.getState();
const viewport = { zoom: 1, panX: 0, panY: 0 };

function TransformCanvas({ initialCrop = null }: { initialCrop?: CanvasInteraction }) {
  const state = useCanvasInteractionState();
  const { setInteraction } = state;
  useLayoutEffect(() => {
    if (initialCrop) setInteraction(initialCrop);
  }, [initialCrop, setInteraction]);
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(null);
  const completionRef = createRef<CropPreviewCompletion>();
  const ports: CanvasInteractionPorts = {
    state,
    containerRef,
    compositorRef: useRef(null),
    dirtyRef: useRef(false),
    tabOperationBusyRef: useRef(false),
    document: editor.document,
    viewport: editor.viewport,
    activeTool: editor.activeTool,
    activeEditTarget: editor.activeEditTarget,
    toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor,
    backgroundColor: editor.backgroundColor,
    showRulers: false,
    showGuides: false,
    snapToGuides: false,
    openImageInDocumentTab: async () => undefined,
    showToast: vi.fn(),
    setCursor: editor.setCursor,
    beginInlineTextEdit: () => false,
    commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
    inlineTextEdit: null,
    showZoomReadout: vi.fn(),
    setViewport: editor.setViewport,
    zoomAtPoint: editor.zoomAtPoint,
    addGuide: editor.addGuide,
    moveGuide: editor.moveGuide,
    deleteGuide: editor.deleteGuide,
    applySelection: editor.applySelection,
    previewDocument: editor.previewDocument,
    commitDocumentChange: editor.commitDocumentChange,
    executeManualDocumentGeometry: vi.fn(),
    commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor,
    setBackgroundColor: editor.setBackgroundColor,
    recordPickedColor: editor.recordPickedColor,
    activeRasterLayer: (source) => {
      const layer = activeLayerOf(source);
      return layer?.type === 'raster' && !layer.locked ? layer : null;
    },
  };
  const gestures = useCanvasInteraction(ports);
  const cropDraft = state.interaction?.type === 'crop' ? state.interaction : null;

  return (
    <TooltipProvider>
      {cropDraft && editor.document ? (
        <CropActionStrip
          canvasFocusRef={containerRef}
          completionRef={completionRef}
          documentSize={editor.document}
          onApply={() => true}
          onCancel={() => {
            setInteraction(null);
            return true;
          }}
          onRectChange={(rect, edge) => gestures.updateCropPreviewRect(rect, edge)}
          rect={cropDraft.rect}
        />
      ) : null}
      <section
        aria-label="Canvas"
        data-crop={cropDraft ? `${cropDraft.rect.x},${cropDraft.rect.y},${cropDraft.rect.w},${cropDraft.rect.h}` : undefined}
        data-transform={state.interaction?.type === 'transform' ? state.interaction.mode : undefined}
        onPointerDown={gestures.onPointerDown}
        onPointerMove={gestures.onPointerMove}
        onPointerUp={(event) => gestures.endPointer(event)}
        onPointerCancel={(event) => gestures.endPointer(event)}
        ref={containerRef}
        tabIndex={-1}
      />
    </TooltipProvider>
  );
}

function pointer(
  canvas: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  point: LocalPoint,
  modifiers: Pick<MouseEventInit, 'shiftKey' | 'altKey'> = {},
) {
  fireEvent(canvas, Object.assign(new MouseEvent(type, {
    ...modifiers,
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    clientX: point.x,
    clientY: point.y,
  }), { pointerId: 1, pointerType: 'mouse' }));
}

function mountCanvas(overrides: Partial<Layer> = {}, activeTool: 'transform' | 'crop' = 'transform', initialCrop: CanvasInteraction = null) {
  const base = createBlankDocument(200, 160, 'Interactive');
  const before = updateLayer(base, base.activeLayerId!, (layer) => ({ ...layer, ...overrides }));
  useEditorStore.getState().setDocument(before);
  useEditorStore.setState({ activeTool, hubOpen: false, viewport });
  render(<TransformCanvas initialCrop={initialCrop} />);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  canvas.releasePointerCapture = vi.fn();
  return { canvas, before, layer: activeLayerOf(before)! };
}

describe('Crop and Free Transform interactive behaviour, races, cancel, and defects', () => {
  beforeEach(() => {
    useEditorStore.setState(baseline, true);
    useCropSession.setState({ custom: false, width: 3, height: 2, flipped: false, constrain: true });
  });

  afterEach(() => {
    cleanup();
    useEditorStore.setState(baseline, true);
    useCropSession.setState({ custom: false, width: 3, height: 2, flipped: false, constrain: true });
  });

  it('cancels a Free Transform corner drag on Escape with zero History and commits a clean second drag with Undo', () => {
    const { canvas, before, layer } = mountCanvas({ offset: { x: 40, y: 30 }, size: { w: 80, h: 60 } });
    const br = transformCorners(layer)[2]!;

    // First drag cancelled mid-flight by Escape.
    pointer(canvas, 'pointerdown', br);
    expect(canvas.dataset.transform).toBe('corner');
    pointer(canvas, 'pointermove', { x: br.x + 30, y: br.y + 20 });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    pointer(canvas, 'pointerup', { x: br.x + 30, y: br.y + 20 });

    expect(canvas.dataset.transform).toBeUndefined();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Second drag commits cleanly and undoes in one step.
    pointer(canvas, 'pointerdown', br);
    pointer(canvas, 'pointermove', { x: br.x + 20, y: br.y + 15 });
    pointer(canvas, 'pointerup', { x: br.x + 20, y: br.y + 15 });

    expect(useEditorStore.getState().history.undoStack.map((c) => c.label)).toEqual(['Free transform']);
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document).toEqual(before);
  });

  it('abandons a Free Transform drag without clobbering when another store edit races mid-drag', () => {
    const { canvas, layer } = mountCanvas({ offset: { x: 40, y: 30 }, size: { w: 80, h: 60 } });
    const br = transformCorners(layer)[2]!;

    pointer(canvas, 'pointerdown', br);
    pointer(canvas, 'pointermove', { x: br.x + 25, y: br.y + 20 });

    // External mutation wins while transform drag is in flight.
    act(() => useEditorStore.getState().setLayerOffset(layer.id, { x: 10, y: 5 }));
    const winningDoc = useEditorStore.getState().document;
    const depthAfterRace = useEditorStore.getState().history.undoStack.length;

    pointer(canvas, 'pointerup', { x: br.x + 25, y: br.y + 20 });

    expect(useEditorStore.getState().document).toBe(winningDoc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depthAfterRace);
    expect(activeLayerOf(useEditorStore.getState().document)?.offset).toEqual({ x: 10, y: 5 });
  });

  it('restores the previous crop box when Escape cancels an in-flight resize drag, then discards on a second Escape', () => {
    const initial: CanvasInteraction = {
      type: 'crop',
      start: { x: 20, y: 20 },
      current: { x: 100, y: 100 },
      rect: { x: 20, y: 20, w: 80, h: 80 },
    };
    const { canvas } = mountCanvas({}, 'crop', initial);

    // Drag SE corner from (100, 100) to (140, 130) then press Escape mid-drag.
    pointer(canvas, 'pointerdown', { x: 100, y: 100 });
    pointer(canvas, 'pointermove', { x: 140, y: 130 });
    expect(canvas.dataset.crop).toBe('20,20,120,110');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(canvas.dataset.crop).toBe('20,20,80,80');

    // Second Escape discards the crop box completely.
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(canvas.dataset.crop).toBeUndefined();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.fails(
    'DEFECT: resizeRectFromHandle breaks locked aspect ratio when a corner or edge handle drags past a document edge (rect.ts:127-199)',
    () => {
      // Square 1:1 crop dragged past right/bottom edge of 100x90 document loses 1:1 aspect ratio (becomes 80x70).
      const cornerClamped = resizeRectFromHandle(
        { x: 20, y: 20, w: 60, h: 60 },
        40,
        40,
        'se',
        { aspectRatio: 1, bounds: { width: 100, height: 90 } },
      );
      expect(cornerClamped.w / cornerClamped.h).toBeCloseTo(1, 6);

      // Edge handle with 1:1 aspect dragged past right edge of 100x100 document becomes 80x90 instead of square.
      const edgeClamped = resizeRectFromHandle(
        { x: 20, y: 20, w: 60, h: 60 },
        30,
        0,
        'e',
        { aspectRatio: 1, bounds: { width: 100, height: 100 } },
      );
      expect(edgeClamped.w / edgeClamped.h).toBeCloseTo(1, 6);
    },
  );

  it.fails(
    'DEFECT: resizeRectFromHandle collapses width to 0 despite minSize=1 when dragging west handle past the right canvas boundary (rect.ts:194-198)',
    () => {
      const collapsed = resizeRectFromHandle(
        { x: 90, y: 10, w: 10, h: 10 },
        20,
        0,
        'w',
        { bounds: { width: 100, height: 100 }, minSize: 1 },
      );
      expect(collapsed.w).toBeGreaterThanOrEqual(1);
    },
  );

  it.fails(
    'DEFECT: typing a negative width in CropActionStrip with a locked aspect ratio expands the crop to full document size because ratioScale goes negative (useCanvasInteraction.ts:8702-8707)',
    () => {
      const initial: CanvasInteraction = {
        type: 'crop',
        start: { x: 20, y: 20 },
        current: { x: 100, y: 100 },
        rect: { x: 20, y: 20, w: 80, h: 80 },
      };
      useEditorStore.getState().updateToolOptions({ cropAspectRatio: '1:1' });
      const { canvas } = mountCanvas({}, 'crop', initial);

      const widthInput = screen.getByRole('spinbutton', { name: cropActionStripCopy.width });
      fireEvent.change(widthInput, { target: { value: '-10' } });

      // A negative typed width must clamp to minimum (1x1), never expand to 160x160 full-height square!
      const [, , w, h] = (canvas.dataset.crop ?? '').split(',').map(Number);
      expect(w).toBe(1);
      expect(h).toBe(1);
    },
  );

  it.fails(
    'DEFECT: LayerTransformFields linked W/H silently drops edits when the proportional partner falls below 1 px with no refusal status or aria-invalid (LayerTransformFields.tsx:66-73,146)',
    () => {
      const doc = createBlankDocument(200, 100, 'Banner');
      const banner = updateLayer(doc, doc.activeLayerId!, (layer) => ({
        ...layer,
        size: { w: 200, h: 10 },
        sourceSize: { w: 200, h: 10 },
      }));
      useEditorStore.getState().setDocument(banner);
      useEditorStore.setState({ hubOpen: false });

      function Live() {
        const current = useEditorStore((state) => activeLayerOf(state.document))!;
        return <LayerTransformFields layer={current} showPosition />;
      }
      render(<CanvasActionsProvider><TooltipProvider><Live /></TooltipProvider></CanvasActionsProvider>);

      const width = screen.getByRole('spinbutton', { name: copy.width });
      width.focus();
      // With linked proportions (200x10), W=10 implies H=0.5 (<1 px). User must receive a refusal status and aria-invalid.
      fireEvent.change(width, { target: { value: '10' } });
      fireEvent.keyDown(width, { key: 'Enter' });

      expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual({ w: 200, h: 10 });
      expect(screen.getByRole('status').textContent).not.toBe('');
      expect(width.getAttribute('aria-invalid')).toBe('true');
    },
  );

  it.fails(
    'DEFECT: Free Transform body drag moves an unlinked mask with the layer instead of compensating maskProperties.offset (useCanvasInteraction.ts:5930-5940)',
    () => {
      const { canvas, layer } = mountCanvas({
        offset: { x: 40, y: 30 },
        size: { w: 80, h: 60 },
        hasMask: true,
        maskLinked: false,
      });
      const initialMaskCorners = transformCorners(maskGeometry(layer));
      const center = quadCentroid(transformCorners(layer));

      pointer(canvas, 'pointerdown', center);
      expect(canvas.dataset.transform).toBe('quad-move');
      pointer(canvas, 'pointermove', { x: center.x + 25, y: center.y + 15 });
      pointer(canvas, 'pointerup', { x: center.x + 25, y: center.y + 15 });

      const moved = activeLayerOf(useEditorStore.getState().document)!;
      const movedMaskCorners = transformCorners(maskGeometry(moved));
      // Unlinked mask must remain at its original document coordinates.
      expect(movedMaskCorners[0]!.x).toBeCloseTo(initialMaskCorners[0]!.x, 6);
      expect(movedMaskCorners[0]!.y).toBeCloseTo(initialMaskCorners[0]!.y, 6);
    },
  );

  it.fails(
    'DEFECT: selectCropPreset and selectStraightenTool leave stale useCropSession.flipped=true behind, opening Straighten and later presets sideways (cropPresetCommands.ts:13-29)',
    () => {
      const landscape = createBlankDocument(1200, 800, 'Landscape');
      useEditorStore.getState().setDocument(landscape);
      const start = vi.fn(() => true);

      // User flips a crop ratio (e.g. 16:9 -> 9:16).
      useCropSession.setState({ flipped: true });

      // Selecting Straighten sets cropAspectRatio='original' and should match the landscape 1200x800 ratio (1.5), not 800/1200 (0.667).
      selectStraightenTool(start);
      expect(sessionCropRatio(useEditorStore.getState().toolOptions.cropAspectRatio, landscape)).toBeCloseTo(1200 / 800, 6);

      // Selecting Crop: 4:3 after flipping should produce 4/3 (landscape), not 3/4 (portrait).
      useCropSession.setState({ flipped: true });
      selectCropPreset('4:3', start);
      expect(sessionCropRatio(useEditorStore.getState().toolOptions.cropAspectRatio, landscape)).toBeCloseTo(4 / 3, 6);
    },
  );
});
