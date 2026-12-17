// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createBlankDocument, updateLayer } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { geometryControlMeta } from '@/lib/shell/toolStatus';

import { LayerTransformNumberInput } from './LayerTransformNumberInput';
import { ToolGeometryControls } from './ToolGeometryControls';

const canvasActions = vi.hoisted(() => ({ isCanvasEditActive: () => false, showToast: () => undefined }));
vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => canvasActions,
}));

const baseline = useEditorStore.getState();
beforeEach(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  useEditorStore.setState(baseline, true);
  useEditorStore.getState().setDocument(createBlankDocument(100, 80, 'Geometry'));
  useEditorStore.getState().setActiveTool('transform');
  useEditorStore.setState({ hubOpen: false });
});
afterEach(cleanup);

it('an arrow key steps from the shown figure and keeps one decimal', () => {
  const onCommit = vi.fn();
  render(<TooltipProvider><LayerTransformNumberInput aria-label="H" label="H" min={1} onCommit={onCommit} value={133.33333333333334} /></TooltipProvider>);
  const field = screen.getByRole('spinbutton', { name: 'H' }) as HTMLInputElement;
  expect(field.value).toBe('133.3');
  field.focus();
  fireEvent.keyDown(field, { key: 'ArrowUp' });
  expect(field.value).toBe('134.3');
  fireEvent.keyDown(field, { key: 'ArrowDown', shiftKey: true });
  expect(field.value).toBe('124.3');
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(onCommit).toHaveBeenCalledWith(124.3);
});

it('the arrow min clamp never lands below the minimum', () => {
  render(<TooltipProvider><LayerTransformNumberInput aria-label="W" label="W" min={0.25} onCommit={() => undefined} value={0.5} /></TooltipProvider>);
  const field = screen.getByRole('spinbutton', { name: 'W' }) as HTMLInputElement;
  field.focus();
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  expect(field.value).toBe('0.3');
});

function Live() {
  const layer = useEditorStore((state) => activeLayerOf(state.document));
  return <ToolGeometryControls layer={layer} tool="transform" />;
}

function renderWithCanvas() {
  render(
    <CanvasActionsProvider><TooltipProvider>
      <div id="canvas-workspace" tabIndex={-1} />
      <Live />
    </TooltipProvider></CanvasActionsProvider>,
  );
  const meta = (field: 'x' | 'y') => geometryControlMeta(field, activeLayerOf(useEditorStore.getState().document)).ariaLabel;
  return {
    x: () => screen.getByRole('spinbutton', { name: meta('x') }) as HTMLInputElement,
    y: () => screen.getByRole('spinbutton', { name: meta('y') }) as HTMLInputElement,
  };
}

function setRotatedQuad() {
  const state = useEditorStore.getState();
  const document = state.document!;
  const layer = activeLayerOf(document)!;
  const corners = [
    { x: 12.679491924311236, y: 7.320508075688775 }, { x: 99.28203230275508, y: 57.32050807568878 },
    { x: 59.28203230275508, y: 126.60254037844386 }, { x: -27.320508075688775, y: 76.60254037844386 },
  ] as const;
  const next = updateLayer(document, layer.id, (current) => ({ ...current, rotation: Math.PI / 6, quad: { corners } }));
  act(() => state.previewDocument(next));
  return next;
}

it('options-bar X and Y show one decimal for a rotated quad, and the shown figure is not a move', () => {
  const { x, y } = renderWithCanvas();
  const before = setRotatedQuad();
  expect(x().value).toMatch(/^-?\d+(\.\d)?$/);
  expect(y().value).toMatch(/^-?\d+(\.\d)?$/);
  expect(x().value).toBe('-27.3');
  const depth = useEditorStore.getState().history.undoStack.length;
  x().focus();
  fireEvent.change(x(), { target: { value: x().value } });
  fireEvent.keyDown(x(), { key: 'Enter' });
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth);
  expect(useEditorStore.getState().document).toBe(before);
  expect(x().value).toBe('-27.3');
});

it('options-bar arrows step from the shown X and still commit one exact move', () => {
  const { x } = renderWithCanvas();
  setRotatedQuad();
  const depth = useEditorStore.getState().history.undoStack.length;
  x().focus();
  fireEvent.keyDown(x(), { key: 'ArrowUp' });
  expect(x().value).toBe('-26.3');
  fireEvent.keyDown(x(), { key: 'Enter' });
  const layer = activeLayerOf(useEditorStore.getState().document)!;
  expect(Math.min(...layer.quad!.corners.map((corner) => corner.x))).toBeCloseTo(-26.3, 9);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
  expect(x().value).toBe('-26.3');
});
