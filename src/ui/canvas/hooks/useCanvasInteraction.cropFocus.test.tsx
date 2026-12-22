// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TOOL_LABELS } from '@/lib/shell/keymap';
import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { Toolbar } from '@/ui/layout/Toolbar';
import { TooltipProvider } from '@/ui/primitives';
import type { CanvasInteraction } from './interactionTypes';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

const crop: CanvasInteraction = {
  type: 'crop',
  start: { x: 25, y: 25 },
  current: { x: 75, y: 75 },
  rect: { x: 25, y: 25, w: 50, h: 50 },
};

function Canvas({ initialCrop }: { initialCrop: CanvasInteraction }) {
  const state = useCanvasInteractionState();
  const { setInteraction } = state;
  useLayoutEffect(() => setInteraction(initialCrop), [initialCrop, setInteraction]);
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(null);
  const ports: CanvasInteractionPorts = {
    state, containerRef,
    compositorRef: useRef(null), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: editor.activeTool,
    activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor,
    showRulers: false, showGuides: false, snapToGuides: false,
    openImageInDocumentTab: async () => undefined, showToast: vi.fn(), setCursor: editor.setCursor,
    beginInlineTextEdit: () => false, commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
    inlineTextEdit: null, showZoomReadout: vi.fn(), setViewport: editor.setViewport,
    zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide,
    deleteGuide: editor.deleteGuide, applySelection: editor.applySelection,
    previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange,
    executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor,
    recordPickedColor: editor.recordPickedColor, activeRasterLayer: activeLayerOf,
  };
  const interaction = useCanvasInteraction(ports);
  const draft = state.interaction?.type === 'crop' ? state.interaction : null;
  return (
    <section
      aria-label="Canvas"
      data-gesture={draft?.horizon ? 'horizon' : draft?.drag?.kind}
      id="canvas-workspace"
      onPointerDown={interaction.onPointerDown}
      onPointerMove={interaction.onPointerMove}
      onPointerUp={interaction.endPointer}
      ref={containerRef}
      tabIndex={-1}
    >
      {draft && <output aria-label="Crop draft" data-angle={draft.angle}>{draft.rect.w} × {draft.rect.h}</output>}
    </section>
  );
}

function pointer(
  canvas: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  [clientX, clientY]: readonly [number, number],
  button = 0,
) {
  fireEvent(canvas, Object.assign(new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX, clientY, button, buttons: type === 'pointerup' ? 0 : 1,
  }), { pointerId: 1, pointerType: 'mouse' }));
}

function openEditor(initialCrop: CanvasInteraction) {
  render(
    <TooltipProvider>
      <Toolbar />
      <Canvas initialCrop={initialCrop} />
    </TooltipProvider>,
  );
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  const rail = screen.getByRole('toolbar', { name: 'Editor tools' });
  const cropTool = screen.getByRole('button', { name: new RegExp(`^${TOOL_LABELS.crop} tool`) });
  const bounds = new DOMRect(0, 0, 100, 100);
  for (const target of [canvas, rail]) {
    vi.spyOn(target, 'getClientRects').mockReturnValue(Object.assign([bounds], {
      item: (index: number) => index === 0 ? bounds : null,
    }));
  }
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  canvas.releasePointerCapture = vi.fn();
  rail.scrollTo = vi.fn();
  cropTool.focus();
  fireEvent.click(cropTool);
  expect(document.activeElement).toBe(cropTool);
  expect(useEditorStore.getState().activeTool).toBe('crop');
  return { canvas, cropTool };
}

describe('keyboard ownership of Crop pointer gestures', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Crop focus'));
    useEditorStore.setState({
      activeTool: 'move', experienceMode: 'pro', hubOpen: false,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
  });

  afterEach(() => {
    cleanup();
    useEditorStore.getState().setDocument(null);
  });

  it.each([
    { name: 'new rectangle', initialCrop: null, start: [15, 15], gesture: 'draw' },
    { name: 'redrawn rectangle', initialCrop: crop, start: [5, 5], gesture: 'draw' },
    { name: 'moved rectangle', initialCrop: crop, start: [50, 50], gesture: 'move' },
    { name: 'resized rectangle', initialCrop: crop, start: [75, 75], gesture: 'se' },
    { name: 'horizon', initialCrop: { ...crop, drawHorizon: true }, start: [40, 40], gesture: 'horizon' },
  ] as const)('cancels a $name from the rail with one Escape', ({ initialCrop, start, gesture }) => {
    const { canvas } = openEditor(initialCrop);
    const before = useEditorStore.getState();
    const end = [start[0] + 20, start[1] + 12] as const;

    pointer(canvas, 'pointerdown', start);
    expect(canvas.dataset.gesture).toBe(gesture);
    pointer(canvas, 'pointermove', end);
    pointer(canvas, 'pointerup', end);
    expect(screen.getByRole('status', { name: 'Crop draft' })).toBeDefined();

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });

    expect(document.activeElement).toBe(canvas);
    expect(screen.queryByRole('status', { name: 'Crop draft' })).toBeNull();
    expect(useEditorStore.getState().activeTool).toBe('crop');
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it.each([
    { name: 'a click', end: [5, 5] },
    { name: 'a flat drag', end: [40, 5] },
    { name: 'a few pixels of slip', end: [8, 9] },
  ] as const)('keeps the finished crop and its straighten angle after $name beside it', ({ end }) => {
    const { canvas } = openEditor({ ...crop, angle: 3 });
    pointer(canvas, 'pointerdown', [5, 5]);
    pointer(canvas, 'pointermove', end);
    pointer(canvas, 'pointerup', end);
    const draft = screen.getByRole('status', { name: 'Crop draft' });
    expect(draft.textContent).toBe('50 × 50');
    expect(draft.dataset.angle).toBe('3');
    expect(canvas.dataset.gesture).toBeUndefined();
  });

  it('leaves navigation with the rail for a pan or an off-photo press', () => {
    const { canvas, cropTool } = openEditor(null);
    pointer(canvas, 'pointerdown', [20, 20], 1);
    pointer(canvas, 'pointerup', [20, 20], 1);
    expect(document.activeElement).toBe(cropTool);
    pointer(canvas, 'pointerdown', [120, 120]);
    expect(document.activeElement).toBe(cropTool);
    expect(screen.queryByRole('status', { name: 'Crop draft' })).toBeNull();
  });
});
