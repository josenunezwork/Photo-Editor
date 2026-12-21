// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { geometryControlMeta } from '@/lib/shell/toolStatus';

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

function Live() {
  const layer = useEditorStore((state) => activeLayerOf(state.document));
  return <ToolGeometryControls layer={layer} tool="transform" />;
}

it('the options bar angle accepts 400 as 40 and shows 40, and follows undo', () => {
  render(<CanvasActionsProvider><TooltipProvider><Live /></TooltipProvider></CanvasActionsProvider>);
  const name = geometryControlMeta('angle', activeLayerOf(useEditorStore.getState().document)).ariaLabel;
  const angle = () => screen.getByRole('spinbutton', { name }) as HTMLInputElement;
  angle().focus();
  fireEvent.change(angle(), { target: { value: '400' } });
  fireEvent.keyDown(angle(), { key: 'Enter' });
  const layer = activeLayerOf(useEditorStore.getState().document)!;
  expect(Math.cos(layer.rotation)).toBeCloseTo(Math.cos(40 * Math.PI / 180));
  expect(angle().value).toBe('40');
  act(() => useEditorStore.getState().undo());
  expect(angle().value).toBe('0');
});

function renderWithCanvas() {
  render(
    <CanvasActionsProvider><TooltipProvider>
      <div id="canvas-workspace" tabIndex={-1} />
      <Live />
    </TooltipProvider></CanvasActionsProvider>,
  );
  const meta = (field: 'x' | 'angle') => geometryControlMeta(field, activeLayerOf(useEditorStore.getState().document)).ariaLabel;
  return {
    angle: () => screen.getByRole('spinbutton', { name: meta('angle') }) as HTMLInputElement,
    x: () => screen.getByRole('spinbutton', { name: meta('x') }) as HTMLInputElement,
    workspace: () => document.getElementById('canvas-workspace')!,
  };
}

it('a confirmed 400 is stored as 40, says so in the status line, and adds one History entry', () => {
  const { angle } = renderWithCanvas();
  const before = useEditorStore.getState().history.undoStack.length;
  angle().focus();
  fireEvent.change(angle(), { target: { value: '400' } });
  fireEvent.keyDown(angle(), { key: 'Enter' });
  const layer = activeLayerOf(useEditorStore.getState().document)!;
  expect(layer.rotation).toBeCloseTo(40 * Math.PI / 180, 9);
  expect(angle().value).toBe('40');
  expect(document.getElementById(angle().getAttribute('aria-describedby')!)?.textContent).toBe('400° is the same as 40°.');
  expect(useEditorStore.getState().history.undoStack.length).toBe(before + 1);
});

it('an in-range angle commits without the same-angle notice', () => {
  const { angle } = renderWithCanvas();
  angle().focus();
  fireEvent.change(angle(), { target: { value: '-30' } });
  fireEvent.keyDown(angle(), { key: 'Enter' });
  expect(angle().value).toBe('-30');
  expect(angle().getAttribute('aria-describedby')).toBeNull();
});

it('Escape restores the angle, leaves the field for the canvas, and records nothing', () => {
  const { angle, workspace } = renderWithCanvas();
  const before = useEditorStore.getState().history.undoStack.length;
  angle().focus();
  fireEvent.change(angle(), { target: { value: '12' } });
  fireEvent.keyDown(angle(), { key: 'Escape' });
  expect(angle().value).toBe('0');
  expect(document.activeElement).toBe(workspace());
  expect(useEditorStore.getState().history.undoStack.length).toBe(before);
});

it('Escape with no draft also leaves the field, for X as well', () => {
  const { angle, x, workspace } = renderWithCanvas();
  angle().focus();
  fireEvent.keyDown(angle(), { key: 'Escape' });
  expect(document.activeElement).toBe(workspace());
  x().focus();
  fireEvent.change(x(), { target: { value: '7' } });
  fireEvent.keyDown(x(), { key: 'Escape' });
  expect(x().value).toBe('0');
  expect(document.activeElement).toBe(workspace());
});

it('Escape blurs the field when there is no canvas to move to', () => {
  render(<CanvasActionsProvider><TooltipProvider><Live /></TooltipProvider></CanvasActionsProvider>);
  const name = geometryControlMeta('angle', activeLayerOf(useEditorStore.getState().document)).ariaLabel;
  const angle = screen.getByRole('spinbutton', { name }) as HTMLInputElement;
  angle.focus();
  fireEvent.keyDown(angle, { key: 'Escape' });
  expect(document.activeElement).not.toBe(angle);
});

it('gives the X and Y fields room for a negative four-digit offset after a crop', () => {
  render(<CanvasActionsProvider><TooltipProvider><Live /></TooltipProvider></CanvasActionsProvider>);
  const layer = activeLayerOf(useEditorStore.getState().document);
  for (const field of ['x', 'y'] as const) {
    const input = screen.getByRole('spinbutton', { name: geometryControlMeta(field, layer).ariaLabel });
    const seat = input.closest('[data-geometry-position-field]');
    // 72 px clipped "-1300" to "-13("; 88 px holds five characters beside the field's label.
    expect(seat?.className).toContain('w-[88px]');
  }
});

function geometryFields() {
  render(<CanvasActionsProvider><TooltipProvider><Live /></TooltipProvider></CanvasActionsProvider>);
  const meta = (field: 'x' | 'y' | 'angle') => geometryControlMeta(field, activeLayerOf(useEditorStore.getState().document)).ariaLabel;
  const get = (field: 'x' | 'y' | 'angle') => screen.getByRole('spinbutton', { name: meta(field) }) as HTMLInputElement;
  const type = (field: 'x' | 'y' | 'angle', text: string) => {
    get(field).focus();
    fireEvent.change(get(field), { target: { value: text } });
    fireEvent.keyDown(get(field), { key: 'Enter' });
  };
  return { get, type, layer: () => activeLayerOf(useEditorStore.getState().document)! };
}

it('X, Y and the angle take arithmetic like the W and H fields beside them', () => {
  const { get, type, layer } = geometryFields();
  const before = useEditorStore.getState().history.undoStack.length;
  type('x', '100+25');
  expect(layer().offset.x).toBe(125);
  expect(get('x').value).toBe('125');
  type('x', '*2');
  expect(layer().offset.x).toBe(250);
  type('y', '+10');
  expect(layer().offset.y).toBe(10);
  type('y', '/2');
  expect(layer().offset.y).toBe(5);
  type('angle', '90/2');
  expect(layer().rotation).toBeCloseTo(Math.PI / 4, 9);
  expect(get('angle').value).toBe('45');
  expect(useEditorStore.getState().history.undoStack.length).toBe(before + 5);
});

it('a bad expression keeps the old value, marks the field invalid and records nothing', () => {
  const { get, type, layer } = geometryFields();
  type('x', '40');
  const before = useEditorStore.getState().history.undoStack.length;
  const kept = layer();
  for (const text of ['abc', '5+', '1/0']) {
    type('x', text);
    expect(layer()).toBe(kept);
    expect(get('x').value).toBe('40');
    expect(get('x').getAttribute('aria-invalid')).toBe('true');
  }
  expect(useEditorStore.getState().history.undoStack.length).toBe(before);
  type('x', '41');
  expect(get('x').getAttribute('aria-invalid')).toBeNull();
});

it('an arrow key steps from the typed expression instead of dropping it', () => {
  const { get, layer } = geometryFields();
  get('x').focus();
  fireEvent.change(get('x'), { target: { value: '100+20' } });
  fireEvent.keyDown(get('x'), { key: 'ArrowUp' });
  expect(get('x').value).toBe('121');
  fireEvent.keyDown(get('x'), { key: 'Enter' });
  expect(layer().offset.x).toBe(121);
});

it('the position fields show px and the angle shows deg', () => {
  const { get } = geometryFields();
  const unit = (field: 'x' | 'y' | 'angle') => get(field).closest('label')?.querySelector('[data-number-unit]')?.textContent;
  expect(unit('x')).toBe('px');
  expect(unit('y')).toBe('px');
  expect(unit('angle')).toBe('deg');
});
