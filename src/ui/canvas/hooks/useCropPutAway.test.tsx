// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type EditorState } from '@/state/editorStore';
import { useCropSession } from '@/tools/cropSession';
import { CropSessionOptions } from '@/ui/layout/CropSessionOptions';
import { TooltipProvider } from '@/ui/primitives';

import type { CanvasInteraction } from './interactionTypes';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { CropActionStripSeat } from '@/ui/canvas/overlay/CropActionStripSeat';
import { cropFrameAtRest, useCropPreviewEntry } from './useCropPreviewEntry';
import { useCropPutAway } from './useCropPutAway';

const rect = { h: 40, w: 60, x: 10, y: 20 };
const crop: CanvasInteraction = { angle: 0.1, constrain: true, current: { x: 70, y: 60 }, drawHorizon: true, rect, start: { x: 10, y: 20 }, type: 'crop' };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useCropSession.setState({ custom: false, width: 3, height: 2 });
});

function open(photo: Document) {
  const interactionRef: { current: CanvasInteraction } = { current: crop };
  const containerRef = { current: null };
  const setInteraction = (next: CanvasInteraction) => { interactionRef.current = next; };
  const view = renderHook(
    ({ document, tool }: { document: Document; tool: EditorState['activeTool'] }) => useCropPutAway({ activeTool: tool, containerRef, document, interactionRef, setInteraction }),
    { initialProps: { document: photo, tool: 'crop' as EditorState['activeTool'] } },
  );
  return { interactionRef, use: (tool: EditorState['activeTool'], document = photo) => act(() => view.rerender({ document, tool })) };
}

it('keeps the box under the tools that only move the view', () => {
  const { interactionRef, use } = open(createBlankDocument(100, 100));
  use('hand');
  use('zoom');
  use('crop');
  expect(interactionRef.current).toBe(crop);
});

it('puts the box away for any other tool, and brings it back turned as it was', () => {
  const { interactionRef, use } = open(createBlankDocument(100, 100));
  use('move');
  expect(interactionRef.current).toBeNull();
  use('brush');
  use('crop');
  expect(interactionRef.current).toMatchObject({ angle: 0.1, drawHorizon: false, rect, type: 'crop' });
});

it('does not bring it back over a photo that has changed, nor a second time', () => {
  const photo = createBlankDocument(100, 100);
  const { interactionRef, use } = open(photo);
  use('move');
  use('crop', { ...photo, revision: photo.revision + 1 });
  expect(interactionRef.current).toBeNull();
  use('move', photo);
  use('crop', photo);
  expect(interactionRef.current).toBeNull();
});

it('keeps the box with its photo while another one is in front', () => {
  const photo = createBlankDocument(100, 100), other = createBlankDocument(80, 80);
  const { interactionRef, use } = open(photo);
  use('crop', other);
  expect(interactionRef.current).toBeNull();
  use('crop', photo);
  expect(interactionRef.current).toMatchObject({ angle: 0.1, rect, type: 'crop' });
});

/** Crop in hand on a photo, with the crop entry as CanvasView holds it. */
function openEntry() {
  useEditorStore.getState().setDocument(createBlankDocument(100, 100));
  const { document, history } = useEditorStore.getState();
  useEditorStore.setState({ activeTool: 'crop', hubOpen: false, resourceBridge: {} as never });
  useDocumentTabsStore.setState({ activeTabId: 'tab', tabs: [{ id: 'tab', session: { document, history } }] as never });
  const canvas = Object.assign(globalThis.document.createElement('canvas'), { getClientRects: () => [{}] });
  const section = Object.assign(globalThis.document.createElement('section'), { getClientRects: () => [{}] });
  globalThis.document.body.append(section);
  section.append(canvas);
  const idle = { current: null }, none = { current: new Set() };
  const interactionRef: { current: CanvasInteraction } = { current: null };
  const setInteraction = (next: CanvasInteraction) => { interactionRef.current = next; };
  const state = {
    interactionRef, setInteraction, panRef: idle, pinchRef: idle, spacePressedRef: { current: false }, touchPointersRef: none, touchGesturePointerIdsRef: none,
    strokeRef: idle, quickMaskStrokeRef: idle, cloneRef: idle, convolveRef: idle, smudgeRef: idle, liquifyRef: idle, moveRef: idle, guideDragRef: idle,
  };
  const showToast = vi.fn();
  const focusGeometry = vi.fn(() => true);
  // In the order CanvasView calls them.
  const view = renderHook(({ doc, tool }: { doc: Document | null; tool: EditorState['activeTool'] }) => {
    const entry = useCropPreviewEntry({
      canvasRef: { current: canvas }, completionRef: { current: { focusGeometry } as never }, compositorRef: { current: { isContextLost: () => false } as never },
      containerRef: { current: section }, document: doc, otherWorkIsActive: () => false, showToast, state: { ...state, interaction: interactionRef.current } as never,
    });
    useCropPutAway({ activeTool: tool, containerRef: { current: section }, document: doc, interactionRef, setInteraction });
    return entry;
  }, { initialProps: { doc: document, tool: 'crop' as EditorState['activeTool'] } });
  return { focusGeometry, interactionRef, showToast, view };
}

it('lets Tab go on to the second custom figure', () => {
  const { focusGeometry, view } = openEntry();
  vi.spyOn(globalThis.document, 'hasFocus').mockReturnValue(true);
  useCropSession.setState({ custom: true });
  render(<TooltipProvider><CropSessionOptions choose={vi.fn()} restart={(field) => { view.result.current.start('canvas', field, true); }} /></TooltipProvider>);
  const width = screen.getByRole('spinbutton', { name: 'Custom aspect width' });
  act(() => width.focus());
  fireEvent.change(width, { target: { value: '18' } });
  // A browser takes the focus away and lets the app draw before it gives the focus to the next field.
  act(() => width.blur());
  view.rerender({ doc: useEditorStore.getState().document, tool: 'crop' });
  expect(focusGeometry).not.toHaveBeenCalled();
});

it('keeps a box begun by choosing a ratio, which the entry must not end first', () => {
  const { interactionRef, showToast, view } = openEntry();
  expect(view.result.current.start('canvas')).toBe(true);
  interactionRef.current = crop;
  view.rerender({ doc: useEditorStore.getState().document, tool: 'crop' });
  for (const tool of ['move', 'crop'] as const) act(() => { useEditorStore.setState({ activeTool: tool }); view.rerender({ doc: useEditorStore.getState().document, tool }); });
  expect(showToast).not.toHaveBeenCalled();
  expect(interactionRef.current).toMatchObject({ angle: 0.1, rect, type: 'crop' });
});

it('still starts from a captured start callback after an edit and Undo replace the document', () => {
  const { showToast, view } = openEntry();
  const capturedStart = view.result.current.start;
  useEditorStore.getState().selectAll();
  const edited = useEditorStore.getState();
  useDocumentTabsStore.setState({ activeTabId: 'tab', tabs: [{ id: 'tab', session: { document: edited.document, history: edited.history } }] as never });
  view.rerender({ doc: edited.document, tool: 'crop' });
  expect(capturedStart('canvas', undefined, true)).toBe(true);

  useEditorStore.getState().undo();
  const undone = useEditorStore.getState();
  useDocumentTabsStore.setState({ activeTabId: 'tab', tabs: [{ id: 'tab', session: { document: undone.document, history: undone.history } }] as never });
  view.rerender({ doc: undone.document, tool: 'crop' });
  expect(capturedStart('canvas', undefined, true)).toBe(true);
  expect(showToast).not.toHaveBeenCalled();
});

it('exits Crop to Move when Cancel is pressed on an at-rest crop frame, but keeps Crop when modified', async () => {
  const photo = createBlankDocument(100, 100);
  useEditorStore.setState({ document: photo, activeTool: 'crop', hubOpen: false });
  const atRest: CanvasInteraction = {
    type: 'crop', angle: 0, constrain: false, drawHorizon: false,
    rect: { x: 0, y: 0, w: 100, h: 100 }, start: { x: 0, y: 0 }, current: { x: 100, y: 100 },
  };
  const interactionRef: { current: CanvasInteraction } = { current: atRest };
  const setInteraction = vi.fn((next: CanvasInteraction | ((prev: CanvasInteraction) => CanvasInteraction)) => {
    interactionRef.current = typeof next === 'function' ? next(interactionRef.current) : next;
  });
  const props = {
    commitCrop: vi.fn(),
    compositorRef: { current: null },
    containerRef: { current: null },
    cropPreview: atRest,
    cropPreviewCompletionRef: { current: null },
    cropPreviewEntry: { current: () => true, start: () => true } as unknown as ReturnType<typeof useCropPreviewEntry>,
    cropStripSeated: true,
    dirtyRef: { current: false },
    document: photo,
    interactionRef,
    setInteraction,
    updateCropPreviewRect: vi.fn(),
  };

  // At rest: Cancel exits Crop back to Move.
  const { rerender } = render(<CanvasActionsProvider><TooltipProvider><CropActionStripSeat {...props} /></TooltipProvider></CanvasActionsProvider>);
  fireEvent.click(await screen.findByRole('button', { name: /cancel/i }));
  expect(interactionRef.current).toBeNull();
  expect(useEditorStore.getState().activeTool).toBe('move');

  // Armed Draw Horizon on an untouched frame stays at rest (never blocking Save/Rotate), while Cancel keeps Crop active.
  useEditorStore.setState({ activeTool: 'crop' });
  const armedHorizon: CanvasInteraction = { ...atRest, drawHorizon: true };
  expect(cropFrameAtRest(armedHorizon, photo)).toBe(true);
  interactionRef.current = armedHorizon;
  rerender(<CanvasActionsProvider><TooltipProvider><CropActionStripSeat {...props} cropPreview={armedHorizon} /></TooltipProvider></CanvasActionsProvider>);
  fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
  expect(interactionRef.current).toBeNull();
  expect(useEditorStore.getState().activeTool).toBe('crop');

  // Modified frame: Cancel clears the interaction while staying in Crop.
  useEditorStore.setState({ activeTool: 'crop' });
  interactionRef.current = crop;
  rerender(<CanvasActionsProvider><TooltipProvider><CropActionStripSeat {...props} cropPreview={crop} /></TooltipProvider></CanvasActionsProvider>);
  fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
  expect(interactionRef.current).toBeNull();
  expect(useEditorStore.getState().activeTool).toBe('crop');
});

it('preserves drawHorizon when Straighten starts while switching from Move to Crop', () => {
  const { interactionRef, view } = openEntry();
  useEditorStore.setState({ activeTool: 'move' });
  view.rerender({ doc: useEditorStore.getState().document, tool: 'move' });
  interactionRef.current = null;
  useEditorStore.setState({ activeTool: 'crop' });
  expect(view.result.current.start('canvas', undefined, true, true)).toBe(true);
  // Simulate the first tool-switch render where React interaction state is still null before setInteraction commits.
  interactionRef.current = null;
  view.rerender({ doc: useEditorStore.getState().document, tool: 'crop' });
  expect(interactionRef.current).toMatchObject({ type: 'crop', drawHorizon: true });
});

it('re-opens the Crop frame as soon as resourceBridge returns after context loss', () => {
  const { interactionRef } = openEntry();
  expect(interactionRef.current).toMatchObject({ type: 'crop' });
  // Simulate context loss clearing the bridge and active interaction.
  interactionRef.current = null;
  act(() => useEditorStore.setState({ resourceBridge: null }));
  expect(interactionRef.current).toBeNull();
  // Async context restore publishes a new bridge without changing document or tool.
  act(() => useEditorStore.setState({ resourceBridge: {} as never }));
  expect(interactionRef.current).toMatchObject({ type: 'crop' });
});
