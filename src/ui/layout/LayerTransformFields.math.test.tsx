// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

import { LayerTransformFields } from './LayerTransformFields';
import { transformGeometryCopy as copy } from '@/lib/shell/transformGeometryCopy';

const baseline = useEditorStore.getState();
beforeEach(() => {
  useEditorStore.setState(baseline, true);
  useEditorStore.getState().setDocument(createBlankDocument(100, 80, 'Math'));
  useEditorStore.setState({ hubOpen: false });
  function LiveFields() {
    const current = useEditorStore((state) => activeLayerOf(state.document))!;
    return <LayerTransformFields layer={current} showPosition />;
  }
  render(<CanvasActionsProvider><TooltipProvider><LiveFields /></TooltipProvider></CanvasActionsProvider>);
});
afterEach(cleanup);

const layer = () => activeLayerOf(useEditorStore.getState().document)!;
function enter(name: string, value: string) {
  const input = screen.getByRole('spinbutton', { name });
  input.focus();
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter' });
}
const unlink = () => fireEvent.click(screen.getByRole('button', { name: copy.linked }));

it('accepts arithmetic in width and commits the result', () => {
  unlink();
  enter(copy.width, '100+20');
  expect(layer().size).toEqual({ w: 120, h: 80 });
  enter(copy.width, '*2');
  expect(layer().size.w).toBe(240);
  enter(copy.height, '/2');
  expect(layer().size.h).toBe(40);
});

it('accepts arithmetic in position, rotation and scale, and refuses an unreadable expression', () => {
  const depth = useEditorStore.getState().history.undoStack.length;
  enter(copy.x, '10+5');
  expect(layer().offset.x).toBe(15);
  enter(copy.angle, '30+15');
  expect(layer().rotation).toBeCloseTo(45 * Math.PI / 180);
  enter(copy.scalePercent, '100/2');
  expect(layer().size.w).toBeCloseTo(50);
  const after = useEditorStore.getState().history.undoStack.length;
  expect(after).toBe(depth + 3);
  enter(copy.width, '12+');
  expect(useEditorStore.getState().history.undoStack).toHaveLength(after);
});

it('still honours the minimum when the expression lands below it', () => {
  unlink();
  enter(copy.width, '10-50');
  expect(layer().size.w).toBe(100);
  expect(screen.getByRole('status').textContent).toContain('at least 1');
});

it('prints the unit as a quiet suffix that is never part of the value', () => {
  const units = [...document.querySelectorAll('[data-number-unit]')].map((node) => node.textContent);
  expect(units).toEqual(['px', 'px', 'px', 'px', '°', '%']);
  for (const name of [copy.width, copy.height, copy.x, copy.y, copy.angle, copy.scalePercent]) {
    const input = screen.getByRole('spinbutton', { name }) as HTMLInputElement;
    expect(input.value).toMatch(/^-?[\d.]+$/);
  }
  expect((screen.getByRole('spinbutton', { name: copy.width }) as HTMLInputElement).value).toBe('100');
});

it('keeps proportions with a link toggle between W and H, in one history step', () => {
  const toggle = screen.getByRole('button', { name: copy.linked });
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  const order = [...document.querySelectorAll('input, button')];
  const w = order.indexOf(screen.getByRole('spinbutton', { name: copy.width }));
  const h = order.indexOf(screen.getByRole('spinbutton', { name: copy.height }));
  expect(order.indexOf(toggle)).toBeGreaterThan(w);
  expect(order.indexOf(toggle)).toBeLessThan(h);

  const depth = useEditorStore.getState().history.undoStack.length;
  enter(copy.width, '100+100');
  expect(layer().size).toEqual({ w: 200, h: 160 });
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
  enter(copy.height, '80');
  expect(layer().size).toEqual({ w: 100, h: 80 });
  act(() => useEditorStore.getState().undo());
  expect(layer().size).toEqual({ w: 200, h: 160 });

  unlink();
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  enter(copy.width, '150');
  expect(layer().size).toEqual({ w: 150, h: 160 });
});

it('steps an arithmetic field with the arrows from the shown figure', () => {
  unlink();
  const width = screen.getByRole('spinbutton', { name: copy.width });
  width.focus();
  fireEvent.keyDown(width, { key: 'ArrowUp' });
  fireEvent.keyDown(width, { key: 'ArrowUp', shiftKey: true });
  fireEvent.blur(width);
  expect(layer().size.w).toBe(111);
});
