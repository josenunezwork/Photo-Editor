import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

import { LayerTransformFields } from './LayerTransformFields';
import { transformGeometryCopy as copy } from '@/lib/shell/transformGeometryCopy';

const baseline = useEditorStore.getState();
beforeEach(() => {
  useEditorStore.setState(baseline, true);
  useEditorStore.getState().setDocument(createBlankDocument(100, 80, 'Geometry'));
  useEditorStore.setState({ hubOpen: false });
});
afterEach(cleanup);
function fields() {
  const layer = activeLayerOf(useEditorStore.getState().document)!;
  render(<CanvasActionsProvider><TooltipProvider><LayerTransformFields layer={layer} /></TooltipProvider></CanvasActionsProvider>);
  return layer;
}
function enter(name: string, value: string) {
  const input = screen.getByRole('spinbutton', { name });
  input.focus();
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter' });
}
it('commits linked dimensions once, with exact undo; Escape cancels', () => {
  const layer = fields();
  const before = useEditorStore.getState().document;
  const depth = useEditorStore.getState().history.undoStack.length;
  enter(copy.width, '200');
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual({ w: 200, h: 160 });
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
  act(() => useEditorStore.getState().undo());
  expect(useEditorStore.getState().document).toEqual(before);
  const input = screen.getByRole('spinbutton', { name: copy.height });
  input.focus();
  fireEvent.change(input, { target: { value: '220' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual(layer.size);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth);
});
it('accepts percentages of source dimensions and independent axes', () => {
  fields();
  fireEvent.click(screen.getByRole('checkbox', { name: copy.linked }));
  fireEvent.click(screen.getByRole('radio', { name: copy.percent }));
  enter(copy.width, '50');
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual({ w: 50, h: 80 });
});
it('retires a numeric draft when another document edit wins', () => {
  const layer = fields();
  const input = screen.getByRole('spinbutton', { name: copy.width });
  input.focus();
  fireEvent.change(input, { target: { value: '200' } });
  act(() => useEditorStore.getState().setLayerOffset(layer.id, { x: 1, y: 0 }));
  const before = useEditorStore.getState().document;
  const depth = useEditorStore.getState().history.undoStack.length;
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth);
});
it('exposes all four corner coordinates in distort mode', () => {
  fields();
  fireEvent.click(screen.getByRole('radio', { name: copy.distort }));
  for (const corner of copy.corners) {
    expect(screen.getByRole('spinbutton', { name: corner + ' X' })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: corner + ' Y' })).toBeTruthy();
  }
  enter(copy.corners[0] + ' X', '10');
  expect(activeLayerOf(useEditorStore.getState().document)?.quad?.corners[0].x).toBe(10);
});
